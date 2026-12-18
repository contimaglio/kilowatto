<script lang="ts">
  import { setTheme, theme, type ThemeMode } from '../lib/theme.svelte';

  const OPTIONS: Array<{ mode: ThemeMode; label: string; icon: string }> = [
    { mode: 'auto', label: 'Tema automatico (come il sistema)', icon: 'auto' },
    { mode: 'light', label: 'Tema chiaro', icon: 'sun' },
    { mode: 'dark', label: 'Tema scuro', icon: 'moon' },
  ];
</script>

<div class="switch" role="group" aria-label="Tema">
  {#each OPTIONS as o (o.mode)}
    <button
      type="button"
      title={o.label}
      aria-label={o.label}
      aria-pressed={theme.mode === o.mode}
      onclick={() => setTheme(o.mode)}
    >
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
        {#if o.icon === 'sun'}
          <circle cx="8" cy="8" r="3" />
          <path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1 1M11.6 11.6l1 1M3.4 12.6l1-1M11.6 4.4l1-1" />
        {:else if o.icon === 'moon'}
          <path d="M13 9.5A5.5 5.5 0 0 1 6.5 3a5.5 5.5 0 1 0 6.5 6.5z" />
        {:else}
          <circle cx="8" cy="8" r="5.5" />
          <path d="M8 2.5v11A5.5 5.5 0 0 0 8 2.5z" class="fill" />
        {/if}
      </svg>
    </button>
  {/each}
</div>

<style>
  .switch {
    display: inline-flex;
    padding: 2px;
    gap: 2px;
    border-radius: 999px;
    background: var(--wash);
  }
  button {
    display: grid;
    place-items: center;
    width: 30px;
    height: 28px;
    border: 0;
    border-radius: 999px;
    background: transparent;
    color: var(--ink-2);
    cursor: pointer;
  }
  button:hover {
    color: var(--ink);
  }
  button[aria-pressed='true'] {
    background: var(--surface);
    color: var(--ink);
    box-shadow: 0 0 0 1px var(--ring);
  }
  button:focus-visible {
    outline: 2px solid var(--c-house);
    outline-offset: 1px;
  }
  svg {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.4;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .fill {
    fill: currentColor;
    stroke: none;
  }
</style>
