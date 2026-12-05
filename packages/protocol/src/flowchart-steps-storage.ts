import { z } from "zod";
import { FlowchartIdSchema } from "./flowchart-ids.js";
import { everyStepHolds } from "./flowchart-step-parts.js";
import { ValueFromSchema } from "./flowchart-values.js";

// The logic steps that work on the employee's storage: get, set and remove. Each can fail: the
// office can't be reached in its computer's `storageWaitSeconds`; a set finds the storage full; a
// set's value matches the secret check; a joined key passes MAX_STORAGE_KEY_LENGTH; or a request
// would pass the largest message. A failure takes its `failed` way out if it has one, giving why in
// `givesWhyItFailed`, and ends that path if not.

/** The most parts a key is built from. */
export const MAX_STORAGE_KEY_PARTS = 10;
/** The longest fixed text of a key's part: ten of them always fit MAX_STORAGE_KEY_LENGTH. */
export const MAX_STORAGE_KEY_TEXT_LENGTH = 200;
/** The longest key, joined. */
export const MAX_STORAGE_KEY_LENGTH = 2_000;
/** The most days a set keeps its value. */
export const MAX_KEPT_FOR_DAYS = 3_650;

/** One part of a key: fixed text, or a variable's value as text. A key is its parts joined. */
export const StorageKeyPartSchema = z.union([
  z.object({ text: z.string().min(1).max(MAX_STORAGE_KEY_TEXT_LENGTH) }),
  z.object({ variable: FlowchartIdSchema }),
]);

const Key = z.array(StorageKeyPartSchema).max(MAX_STORAGE_KEY_PARTS);

/**
 * Sets `givesTheValue` to the value kept under its key. When nothing is kept there, the variable
 * takes its type's empty value ("", 0, no, an empty list), and a one-of is left unset.
 * `givesWhetherFound` is yes or no.
 */
export const GetStepSchema = z.object({
  ...everyStepHolds,
  kind: z.literal("get"),
  key: Key,
  givesTheValue: FlowchartIdSchema.optional(),
  givesWhetherFound: FlowchartIdSchema.optional(),
  givesWhyItFailed: FlowchartIdSchema.optional(),
});

/**
 * Keeps `value` under its key, for `keptForDays` (absent: until removed). `how: "add"` adds a number
 * to the one kept, which counts as 0 when absent, as one act on the office.
 */
export const SetStepSchema = z.object({
  ...everyStepHolds,
  kind: z.literal("set"),
  key: Key,
  value: ValueFromSchema.optional(),
  how: z.enum(["replace", "add"]),
  keptForDays: z.number().int().min(1).max(MAX_KEPT_FOR_DAYS).optional(),
  givesWhyItFailed: FlowchartIdSchema.optional(),
});

/** Removes what is kept under its key. */
export const RemoveStepSchema = z.object({
  ...everyStepHolds,
  kind: z.literal("remove"),
  key: Key,
  givesWhyItFailed: FlowchartIdSchema.optional(),
});

export type StorageKeyPart = z.infer<typeof StorageKeyPartSchema>;
export type GetStep = z.infer<typeof GetStepSchema>;
export type SetStep = z.infer<typeof SetStepSchema>;
export type RemoveStep = z.infer<typeof RemoveStepSchema>;
