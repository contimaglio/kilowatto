-- no-transaction
-- Continuous aggregate (spec §5.4). Le CREATE MATERIALIZED VIEW ... continuous non possono
-- girare dentro una transazione: il runner esegue questo file un'istruzione alla volta.
-- Ogni bucket calcola tutte le funzioni; chi legge sceglie in base a metric.agg.

CREATE MATERIALIZED VIEW agg_5m WITH (timescaledb.continuous, timescaledb.materialized_only = false) AS
SELECT time_bucket(INTERVAL '5 minutes', time) AS bucket,
       metric_id,
       avg(value) AS avg, min(value) AS min, max(value) AS max,
       sum(value) AS sum, count(*) AS n,
       first(value, time) AS first, last(value, time) AS last,
       avg(sin(radians(value))) AS sin_avg, avg(cos(radians(value))) AS cos_avg
FROM measurement
GROUP BY bucket, metric_id
WITH NO DATA;

CREATE MATERIALIZED VIEW agg_1h WITH (timescaledb.continuous, timescaledb.materialized_only = false) AS
SELECT time_bucket(INTERVAL '1 hour', time) AS bucket,
       metric_id,
       avg(value) AS avg, min(value) AS min, max(value) AS max,
       sum(value) AS sum, count(*) AS n,
       first(value, time) AS first, last(value, time) AS last,
       avg(sin(radians(value))) AS sin_avg, avg(cos(radians(value))) AS cos_avg
FROM measurement
GROUP BY bucket, metric_id
WITH NO DATA;

-- Giorno in ora locale: gestisce giorni da 23 e 25 ore.
CREATE MATERIALIZED VIEW agg_1d WITH (timescaledb.continuous, timescaledb.materialized_only = false) AS
SELECT time_bucket(INTERVAL '1 day', time, 'Europe/Rome') AS bucket,
       metric_id,
       avg(value) AS avg, min(value) AS min, max(value) AS max,
       sum(value) AS sum, count(*) AS n,
       first(value, time) AS first, last(value, time) AS last,
       avg(sin(radians(value))) AS sin_avg, avg(cos(radians(value))) AS cos_avg
FROM measurement
GROUP BY bucket, metric_id
WITH NO DATA;

-- Refresh: finestra di qualche giorno per accogliere flush a blocchi e upsert tardivi.
-- start_offset resta molto sotto la retention dei dati grezzi (1 anno): gli aggregati
-- già materializzati non vengono mai ricalcolati su dati cancellati.
SELECT add_continuous_aggregate_policy('agg_5m', start_offset => INTERVAL '3 days', end_offset => INTERVAL '10 minutes', schedule_interval => INTERVAL '15 minutes');
SELECT add_continuous_aggregate_policy('agg_1h', start_offset => INTERVAL '3 days', end_offset => INTERVAL '1 hour', schedule_interval => INTERVAL '1 hour');
SELECT add_continuous_aggregate_policy('agg_1d', start_offset => INTERVAL '7 days', end_offset => INTERVAL '1 hour', schedule_interval => INTERVAL '1 hour');

-- Nessuna retention sugli aggregati: si conservano per sempre. Compressione dopo 30 giorni.
ALTER MATERIALIZED VIEW agg_5m SET (timescaledb.compress = true);
ALTER MATERIALIZED VIEW agg_1h SET (timescaledb.compress = true);
SELECT add_compression_policy('agg_5m', compress_after => INTERVAL '30 days');
SELECT add_compression_policy('agg_1h', compress_after => INTERVAL '30 days');
