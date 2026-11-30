// The user's choice of hours or minutes, shared with Elbert's own statistics
// pages: the setting lives in Elbert (`elbert.stats`) and follows changes made
// on /stats or in Settings.

import { isTimeUnit, type TimeUnit } from './time';

let current: TimeUnit = 'auto';
const listeners = new Set<(unit: TimeUnit) => void>();

export const timeUnit = (): TimeUnit => current;

function adopt(unit: TimeUnit) {
  if (unit === current) return;
  current = unit;
  for (const fn of listeners) fn(unit);
}

/** Calls [fn] whenever the unit changes; returns the unsubscribe. */
export function onTimeUnitChange(fn: (unit: TimeUnit) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Reads the setting and starts following it. Call once on activation. */
export async function initTimeUnit() {
  try {
    const stored = await elbert.stats?.timeUnit();
    if (isTimeUnit(stored)) current = stored;
  } catch (e) {
    console.debug(`reading the time unit failed: ${e instanceof Error ? e.message : e}`);
  }
  elbert.stats?.onTimeUnitChange((unit) => {
    if (isTimeUnit(unit)) adopt(unit);
  });
}

export async function setTimeUnit(unit: TimeUnit) {
  adopt(unit);
  try {
    await elbert.stats?.setTimeUnit(unit);
  } catch (e) {
    console.debug(`saving the time unit failed: ${e instanceof Error ? e.message : e}`);
  }
}
