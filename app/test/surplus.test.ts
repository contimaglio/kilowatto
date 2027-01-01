import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { parseFileConfig } from '../src/config.js';
import { SurplusService } from '../src/control/surplus.js';
import { memoryStore } from './helpers.js';

// Valori fissi, indipendenti da quelli scelti per la casa.
const cfg = parseFileConfig('devices:\n  - { code: net, driver: internet-dns, name: net }\nsurplus: { start_export_w: 1000, raise_c: 1 }\n').surplus;
const MIN = 60_000;
const gauge = (code: string) => ({ code, name: code, kind: 'gauge' as const, agg: 'avg' as const });
const state = (code: string) => ({ code, name: code, kind: 'state' as const, agg: 'none' as const });

/** Casa simulata: il tempo avanza a passi di 30 s, l'inverter legge ogni 10 s. */
function house(floors: Record<string, { program: number; temperature: number; minutes?: number }>) {
  let now = Date.parse('2027-01-10T12:00:00Z');
  const inv = { pv: 3000, load: 500, battery: 0, soc: 96, online: true };
  const commands: string[] = [];
  const thermo = Object.entries(floors).map(([code, f]) => {
    const th = {
      code,
      name: code,
      mode: 1,
      setpoint: f.program,
      until: 0,
      fail: false,
      async setTimed(v: number) {
        if (th.fail) throw new Error('cloud');
        commands.push(`${code}=${v}`);
        Object.assign(th, { mode: 2, setpoint: v, until: now + (f.minutes ?? 120) * MIN });
        write();
      },
      async resumeProgram() {
        commands.push(`${code}=auto`);
        Object.assign(th, { mode: 1, setpoint: f.program });
        write();
      },
    };
    const write = () => {
      store.record(`${code}.temperature`, now, f.temperature);
      store.record(`${code}.setpoint`, now, th.setpoint);
      store.record(`${code}.mode`, now, th.mode);
      store.setInfo(`${code}.thermostat`, { season: 'heat', timedMinutes: f.minutes ?? 120 });
    };
    return Object.assign(th, { write, program: f.program });
  });
  const probe = new SurplusService(cfg, null as never, 'inv', [], 'Europe/Rome');
  const store = memoryStore([
    { code: 'inv', driver: 'x', name: 'x', metrics: ['pv_power', 'grid_power', 'house_power', 'soc'].map(gauge) },
    ...thermo.map((t) => ({ code: t.code, driver: 'x', name: 'x', metrics: [gauge('temperature'), gauge('setpoint'), state('mode')] })),
    probe.registration(),
  ]);
  const messages: string[] = [];
  const notifier = { send: async (text: string) => void messages.push(text) };
  const service = new SurplusService(cfg, store, 'inv', thermo, 'Europe/Rome', notifier);
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  service.start();
  service['timer'] && clearInterval(service['timer']);
  vi.useRealTimers();
  const run = async (minutes: number) => {
    for (let i = 0; i < minutes * 2; i++) {
      for (let k = 0; k < 3; k++) {
        now += 10_000;
        if (!inv.online) continue;
        store.record('inv.soc', now, inv.soc);
        store.record('inv.pv_power', now, inv.pv);
        store.record('inv.grid_power', now, inv.pv - inv.load - inv.battery);
        store.record('inv.house_power', now, inv.load);
      }
      for (const t of thermo) {
        if (t.mode === 2 && now >= t.until) Object.assign(t, { mode: 1, setpoint: t.program });
        t.write();
      }
      await service.tick(now);
    }
  };
  return { inv, commands, messages, run, store, thermo };
}

describe('SurplusService', () => {
  it('config/devices.yaml: 1,5 kW per 10 minuti, batteria al 95 %, aumento di 2 °C', () => {
    const text = readFileSync(new URL('../../config/devices.yaml', import.meta.url), 'utf8');
    const env = { INVERTER_HOST: 'x', SHELLY_EM_HOST: 'x', REFOSS_HOST: 'x', SHELLY_LIGHT_HOST: 'x' };
    expect(parseFileConfig(text, env).surplus).toMatchObject({ enabled: true, start_export_w: 1500, start_min: 10, start_soc_pct: 95, raise_c: 2, max_c: 21.5 });
  });

  it('parte solo dopo 10 minuti di fila sopra 1 kW e con la batteria al 95 %', async () => {
    const h = house({ a: { program: 19.5, temperature: 19.9 } });
    h.inv.soc = 94;
    await h.run(20);
    expect(h.commands).toEqual([]);
    h.inv.soc = 95;
    h.inv.load = 2100; // 900 W immessi
    await h.run(1);
    h.inv.load = 500;
    await h.run(9);
    expect(h.commands).toEqual([]);
    await h.run(2);
    expect(h.commands).toEqual(['a=20.5']);
    expect(h.store.getLive('surplus.active')).toMatchObject({ v: 1, label: 'Attivo' });
  });

  it('rispetta il massimo e non tocca i piani già caldi', async () => {
    const h = house({ a: { program: 21, temperature: 20 }, b: { program: 18, temperature: 19.2 }, c: { program: 21.5, temperature: 20 } });
    await h.run(12);
    expect(h.commands).toEqual(['a=21.5']);
  });

  it('se nessun piano può salire resta in attesa', async () => {
    const h = house({ b: { program: 18, temperature: 19.2 } });
    await h.run(15);
    expect(h.store.getLive('surplus.active')?.v).toBe(0);
  });

  it('finisce quando la batteria copre i consumi, ma non prima di 30 minuti', async () => {
    const h = house({ a: { program: 19.5, temperature: 19.9 } });
    await h.run(11);
    Object.assign(h.inv, { load: 3500, battery: -500 }); // rete a zero, scarica la batteria
    await h.run(28);
    expect(h.commands).toEqual(['a=20.5']);
    await h.run(3);
    expect(h.commands).toEqual(['a=20.5', 'a=auto']);
    expect(h.store.getLive('surplus.active')?.v).toBe(0);
  });

  it('una nuvola breve non spegne; senza dati dell\'inverter torna al programma', async () => {
    const h = house({ a: { program: 19.5, temperature: 19.9 } });
    await h.run(45);
    h.inv.pv = 200;
    await h.run(1);
    h.inv.pv = 3000;
    await h.run(10);
    expect(h.commands).toEqual(['a=20.5']);
    h.inv.online = false;
    await h.run(12);
    expect(h.commands.at(-1)).toBe('a=auto');
  });

  it('comando scaduto con il surplus ancora presente: lo ripete dal programma', async () => {
    const h = house({ a: { program: 19.5, temperature: 19.9, minutes: 60 } });
    await h.run(75);
    expect(h.commands).toEqual(['a=20.5', 'a=20.5']);
  });

  it('annullato dall\'utente: niente altri aumenti su quel piano per oggi, sugli altri sì', async () => {
    const h = house({ a: { program: 19.5, temperature: 19.9 }, b: { program: 19, temperature: 19 } });
    await h.run(12);
    await h.thermo[0]!.resumeProgram();
    await h.run(200);
    expect(h.commands.filter((c) => c === 'a=20.5')).toHaveLength(1);
    expect(h.commands.filter((c) => c === 'b=20')).toHaveLength(2);
  });

  it('non tocca un termostato comandato a mano, nemmeno alla fine', async () => {
    const h = house({ a: { program: 19.5, temperature: 19 }, b: { program: 19.5, temperature: 19 } });
    await h.thermo[0]!.setTimed(22);
    await h.run(12);
    await h.thermo[1]!.setTimed(21); // l'utente cambia l'aumento
    Object.assign(h.inv, { pv: 0 });
    await h.run(45);
    expect(h.commands).toEqual(['a=22', 'b=20.5', 'b=21']);
  });

  it('Telegram: un messaggio quando parte e uno quando finisce, non a ogni comando ripetuto', async () => {
    const h = house({ a: { program: 19.5, temperature: 19.9, minutes: 60 }, b: { program: 18, temperature: 19.2 } });
    await h.run(75);
    expect(h.commands).toEqual(['a=20.5', 'a=20.5']);
    expect(h.messages).toEqual(['☀️ Surplus fotovoltaico: temperatura alzata.\na: richiesti 20,5 °C, ora 19,9 °C.\nImmissione 2,5 kW, batteria 96 %.']);
    h.inv.pv = 0;
    await h.run(12);
    expect(h.messages).toHaveLength(2);
    expect(h.messages[1]).toMatch(/^🌙 .*finito dopo 1 h \d+ min: la casa consuma più della produzione\.\na: ora 19,9 °C\.$/);
  });

  it('Telegram: avvisa se l\'utente annulla o se il ritorno al programma fallisce', async () => {
    const h = house({ a: { program: 19.5, temperature: 19.9 } });
    await h.run(12);
    await h.thermo[0]!.resumeProgram();
    await h.run(1);
    expect(h.messages.at(-1)).toMatch(/annullato a mano/);

    const k = house({ a: { program: 19.5, temperature: 19.9 } });
    await k.run(12);
    vi.spyOn(k.thermo[0]!, 'resumeProgram').mockRejectedValue(new Error('cloud'));
    k.inv.pv = 0;
    await k.run(40);
    expect(k.messages).toHaveLength(2);
    expect(k.messages[1]).toMatch(/a: ritorno al programma non riuscito/);
  });

  it('comando fallito: riprova dopo 5 minuti, non a ogni controllo', async () => {
    const h = house({ a: { program: 19.5, temperature: 19 } });
    const spy = vi.spyOn(h.thermo[0]!, 'setTimed');
    h.thermo[0]!.fail = true;
    await h.run(14);
    expect(spy).toHaveBeenCalledTimes(1);
    h.thermo[0]!.fail = false;
    await h.run(3);
    expect(h.commands).toEqual(['a=20.5']);
  });
});
