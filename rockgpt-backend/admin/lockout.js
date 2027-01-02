import AdminLockout from "../models/AdminLockout.js";
import { LOCKOUT_MAX_ATTEMPTS, LOCKOUT_TTL_MS } from "./config.js";

function buildKeys(ip, deviceId) {
  const cleanIp = String(ip || "unknown").trim();
  const cleanDevice = deviceId ? String(deviceId).trim() : null;
  const keys = [{ key: `ip:${cleanIp}`, targetType: "ip", targetValue: cleanIp }];
  if (cleanDevice) {
    keys.push({
      key: `device:${cleanDevice}`,
      targetType: "device",
      targetValue: cleanDevice,
    });
  }
  return keys;
}

export function formatRemainingDuration(ms) {
  const totalSec = Math.max(1, Math.ceil(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const parts = [];
  if (hrs > 0) parts.push(`${hrs}h`);
  if (mins > 0 || hrs > 0) parts.push(`${mins}m`);
  parts.push(`${secs}s`);
  return {
    remainingSeconds: totalSec,
    formatted: parts.join(" "),
  };
}

async function ensureLockoutDocs(keySpecs) {
  const now = new Date();
  await Promise.all(
    keySpecs.map(async ({ key, targetType, targetValue }) => {
      try {
        await AdminLockout.updateOne(
          { key },
          {
            $setOnInsert: {
              key,
              targetType,
              targetValue,
              attempts: 0,
              inFlight: 0,
              inFlightSince: null,
              lockedUntil: null,
              evaluationsCount: 0,
            },
          },
          { upsert: true }
        );
      } catch (err) {
        // Ignore E11000 duplicate key race under concurrent first requests
        if (err?.code !== 11000) throw err;
      }

      // Expire strictly elapsed lockouts only (> 6h old)
      await AdminLockout.updateOne(
        { key, lockedUntil: { $ne: null, $lte: now } },
        {
          $set: {
            attempts: 0,
            inFlight: 0,
            inFlightSince: null,
            lockedUntil: null,
          },
        }
      );

      // Reclaim abandoned in-flight slots only if >30s old (process crash recovery)
      await AdminLockout.updateOne(
        {
          key,
          inFlight: { $gt: 0 },
          inFlightSince: { $lt: new Date(now.getTime() - 30_000) },
        },
        { $set: { inFlight: 0, inFlightSince: null } }
      );
    })
  );
}

export async function getActiveLockout(ip, deviceId) {
  const keySpecs = buildKeys(ip, deviceId);
  const now = new Date();
  const lockedDoc = await AdminLockout.findOne({
    key: { $in: keySpecs.map((k) => k.key) },
    lockedUntil: { $gt: now },
  })
    .sort({ lockedUntil: -1 })
    .lean();

  if (!lockedDoc) return { locked: false };
  const remainingMs = new Date(lockedDoc.lockedUntil).getTime() - now.getTime();
  const { remainingSeconds, formatted } = formatRemainingDuration(remainingMs);
  return {
    locked: true,
    lockedUntil: lockedDoc.lockedUntil,
    remainingSeconds,
    formattedRemaining: formatted,
  };
}

/**
 * Atomically reserves an authentication evaluation slot across both IP and device.
 * Under 50 parallel wrong attempts, MongoDB document locks ensure at most 2 requests
 * acquire slots and execute password/TOTP verification.
 */
export async function acquireEvaluationSlot({ ip, deviceId }) {
  const keySpecs = buildKeys(ip, deviceId);
  await ensureLockoutDocs(keySpecs);

  const now = new Date();
  const acquiredKeys = [];

  for (const spec of keySpecs) {
    const doc = await AdminLockout.findOneAndUpdate(
      {
        key: spec.key,
        $or: [{ lockedUntil: null }, { lockedUntil: { $lte: now } }],
        $expr: {
          $lt: [{ $add: ["$attempts", "$inFlight"] }, LOCKOUT_MAX_ATTEMPTS],
        },
      },
      {
        $inc: { inFlight: 1, evaluationsCount: 1 },
        $set: { inFlightSince: now, lastAttemptIp: String(ip || "unknown") },
      },
      { returnDocument: "after" }
    );

    if (!doc) {
      // Roll back already acquired slots if the second key is full/locked
      if (acquiredKeys.length > 0) {
        await AdminLockout.updateMany(
          { key: { $in: acquiredKeys } },
          [
            {
              $set: {
                inFlight: { $max: [0, { $subtract: ["$inFlight", 1] }] },
                evaluationsCount: {
                  $max: [0, { $subtract: ["$evaluationsCount", 1] }],
                },
              },
            },
          ],
          { updatePipeline: true }
        );
      }

      // Check existing lockout or briefly wait once in case parallel slot is finishing failure lock
      let lockState = await getActiveLockout(ip, deviceId);
      if (!lockState.locked) {
        await new Promise((r) => setTimeout(r, 90));
        lockState = await getActiveLockout(ip, deviceId);
      }

      return {
        acquired: false,
        locked: true,
        lockedUntil: lockState.locked
          ? lockState.lockedUntil
          : new Date(Date.now() + LOCKOUT_TTL_MS),
        remainingSeconds: lockState.locked ? lockState.remainingSeconds : Math.floor(LOCKOUT_TTL_MS / 1000),
        formattedRemaining: lockState.locked ? lockState.formattedRemaining : "6h 0m 0s",
      };
    }

    acquiredKeys.push(spec.key);
  }

  return {
    acquired: true,
    keys: acquiredKeys,
  };
}

/**
 * Releases reserved slot on Step 1 pass without resetting attempts,
 * so Step 2 failure counts together with Step 1 toward the 2-attempt cap.
 */
export async function releaseEvaluationSlotWithoutPenalty(keys) {
  if (!Array.isArray(keys) || !keys.length) return;
  await AdminLockout.updateMany(
    { key: { $in: keys } },
    [{ $set: { inFlight: { $max: [0, { $subtract: ["$inFlight", 1] }] } } }],
    { updatePipeline: true }
  );
}

/**
 * Records a failed attempt atomically and triggers the 6-hour lock on attempt 2.
 */
export async function recordLockoutFailure(keys, ip = "unknown") {
  if (!Array.isArray(keys) || !keys.length) {
    return { lockedNow: false, attempts: 0 };
  }
  const failTime = new Date();
  const lockUntilDate = new Date(failTime.getTime() + LOCKOUT_TTL_MS);

  const results = await Promise.all(
    keys.map((key) =>
      AdminLockout.findOneAndUpdate(
        { key },
        [
          {
            $set: {
              inFlight: { $max: [0, { $subtract: ["$inFlight", 1] }] },
              attempts: { $add: ["$attempts", 1] },
              lastFailedAt: failTime,
              lastAttemptIp: String(ip || "unknown"),
            },
          },
          {
            $set: {
              lockedUntil: {
                $cond: [
                  { $gte: ["$attempts", LOCKOUT_MAX_ATTEMPTS] },
                  lockUntilDate,
                  "$lockedUntil",
                ],
              },
            },
          },
        ],
        { returnDocument: "after", updatePipeline: true }
      )
    )
  );

  const maxAttempts = Math.max(0, ...results.map((r) => Number(r?.attempts || 0)));
  const lockedNow = results.some(
    (r) => r?.lockedUntil && new Date(r.lockedUntil).getTime() > Date.now()
  );
  return {
    lockedNow,
    attempts: maxAttempts,
    lockedUntil: lockedNow ? lockUntilDate : null,
  };
}

export async function clearLockoutForTarget(ip, deviceId) {
  const keySpecs = buildKeys(ip, deviceId);
  await AdminLockout.updateMany(
    { key: { $in: keySpecs.map((k) => k.key) } },
    {
      $set: {
        attempts: 0,
        inFlight: 0,
        inFlightSince: null,
        lockedUntil: null,
      },
    }
  );
}
