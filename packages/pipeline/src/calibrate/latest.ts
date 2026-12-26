import { CalibrationSchema, type Calibration } from '@nrs/core';
import type { Db } from '../db.ts';

// No Node imports here: the hosted demo runs this in the browser.

/** The latest saved calibration for this model + prompt, or null. */
export function latestCalibration(
  db: Db,
  model: string,
  promptVersion: string,
): Calibration | null {
  const row = db
    .prepare(
      `SELECT * FROM calibrations WHERE model = ? AND prompt_version = ? ORDER BY id DESC LIMIT 1`,
    )
    .get(model, promptVersion) as Record<string, unknown> | undefined;
  if (!row) return null;
  return CalibrationSchema.parse({
    status: row.status,
    reasons: JSON.parse(row.reasons_json as string),
    model: row.model,
    promptVersion: row.prompt_version,
    evalCreatedAt: row.eval_created_at,
    categoryAccuracy: row.category_accuracy,
    inflationRate: row.inflation_rate,
    goldenCases: row.golden_cases,
    seedCases: row.seed_cases,
    createdAt: row.created_at,
  });
}
