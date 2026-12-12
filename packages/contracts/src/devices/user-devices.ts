import { z } from "zod";

/** Owner-session revoke: DELETE `${USER_DEVICE_PATH}/:deviceId`. Device-token self revoke: DELETE `${USER_DEVICE_PATH}/self`. */
export const USER_DEVICE_PATH = "/api/devices";
export const USER_DEVICE_PAIR_PATH = `${USER_DEVICE_PATH}/pair`;
export const USER_DEVICE_CONNECT_PATH = `${USER_DEVICE_PATH}/connect`;
export const BROWSER_EGRESS_BROWSER_PATH = `${USER_DEVICE_PATH}/browser-egress`;
export const BROWSER_EGRESS_DESKTOP_PATH = `${BROWSER_EGRESS_BROWSER_PATH}/join`;
export const BROWSER_EGRESS_BOTS_PATH = `${BROWSER_EGRESS_BROWSER_PATH}/bots`;
/** POST with the device token and the sign-in cookie: ties a pairing that predates session tracking to that sign-in. */
export const USER_DEVICE_SESSION_PATH = `${USER_DEVICE_PATH}/self/session`;

export const userDevicePairRequest = z.object({
  name: z.string().min(1).max(128),
  /** An Android phone pairs as a phone; every other platform is a computer. */
  platform: z.enum(["darwin", "win32", "linux", "android"]),
  /** A random request key reused when a pairing response is lost; never a bearer credential. */
  pairingKey: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
});
export type UserDevicePairRequest = z.infer<typeof userDevicePairRequest>;

/** A 409 code: the pairing key already paired a device under another sign-in; pair with a new key. */
export const PAIRING_KEY_TAKEN = "PAIRING_KEY_TAKEN";

export interface UserDevicePairResponse {
  deviceId: string;
  /** The account it was paired for. This computer's consent belongs to that account. */
  userId: string;
  /** The server keeps only its hash. */
  token: string;
}

export const userDeviceListSchema = z.object({
  devices: z.array(
    z.object({
      deviceId: z.string(),
      name: z.string(),
      platform: z.string().optional(),
      connected: z.boolean(),
      bound: z.boolean().optional(),
    }),
  ),
  /** Absent from older servers. */
  phones: z
    .array(z.object({ deviceId: z.string(), name: z.string() }))
    .optional()
    .default([]),
});
export type UserDeviceList = z.infer<typeof userDeviceListSchema>;
export type UserDeviceSummary = UserDeviceList["devices"][number];
export type UserPhoneSummary = UserDeviceList["phones"][number];

const screenCoordinate = z.number().min(0).max(1);
export const pairedScreenInput = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("pointer"),
    phase: z.enum(["down", "move", "up"]),
    x: screenCoordinate,
    y: screenCoordinate,
    button: z.enum(["left", "right", "middle"]),
  }),
  z.object({
    kind: z.literal("wheel"),
    x: screenCoordinate,
    y: screenCoordinate,
    delta: z.number().int().min(-1200).max(1200),
  }),
  z.object({
    kind: z.literal("key"),
    key: z.string().min(1).max(32),
    code: z.string().max(32),
    ctrl: z.boolean(),
    alt: z.boolean(),
    shift: z.boolean(),
  }),
]);
export type PairedScreenInput = z.infer<typeof pairedScreenInput>;

const screenId = z.uuid();
export const pairedScreenRequest = z.discriminatedUnion("action", [
  z.object({ action: z.literal("open") }),
  z.object({ action: z.literal("frame"), id: screenId }),
  z.object({ action: z.literal("takeControl"), id: screenId }),
  z.object({ action: z.literal("releaseControl"), id: screenId, controlId: screenId }),
  z.object({
    action: z.literal("input"),
    id: screenId,
    controlId: screenId,
    input: pairedScreenInput,
  }),
  z.object({ action: z.literal("close"), id: screenId }),
]);
export type PairedScreenRequest = z.infer<typeof pairedScreenRequest>;

export const pairedScreenFrame = z.object({
  jpeg: z
    .string()
    .regex(/^[a-z0-9+/]+={0,2}$/i)
    .max(1024 * 1024),
});
