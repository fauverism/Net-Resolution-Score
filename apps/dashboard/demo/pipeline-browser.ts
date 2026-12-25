// What the dashboard API needs from @nrs/pipeline, without its Node-only modules (fs, the
// SQLite driver, the Anthropic SDK). The demo build aliases '@nrs/pipeline' to this file.
export { loadPeriodScores, type PeriodRow } from '../../../packages/pipeline/src/aggregate/load.ts';
export { latestCalibration } from '../../../packages/pipeline/src/calibrate/latest.ts';
export { redact } from '../../../packages/pipeline/src/redact/redact.ts';
export type { Db } from '../../../packages/pipeline/src/db.ts';
