/**
 * Reproducible property coverage for the IPC trust boundary. These mirror
 * app/MatterHelm.Tests/ProtocolPropertyTests.cs; keep both sides exercising
 * the same accepted frame families and malformed-input classes.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  ActionFrameSchema,
  CUSTOM_KEY_MAX_LENGTH,
  MatterStatusFrameSchema,
  PROTOCOL_VERSION,
  parseSidecarFrame,
  parseTrayFrame,
} from "./protocol.js";

const PROPERTY_OPTIONS = { seed: 0x13062026, numRuns: 300 };
const FIXED_ACTION_ID = "00000000-0000-4000-8000-000000000000";

const uuidArbitrary = fc.uuid();
const nonEmptyStringArbitrary = fc.string({ minLength: 1 });
const customKeyArbitrary = fc
  .stringMatching(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .filter((key) => key.length <= CUSTOM_KEY_MAX_LENGTH);

// BLUEPRINT §2.3 fixes volume to integers 0..100, matching the C# property
// generator. The bound is written here rather than derived from the schema so
// a changed schema bound fails the literal-edge test below instead of
// silently reshaping this generator.
const volumeArbitrary = fc.integer({ min: 0, max: 100 });

const actionBaseArbitraries = {
  v: fc.constant(PROTOCOL_VERSION),
  type: fc.constant("action"),
  id: uuidArbitrary,
};

const bareActionArbitraries = [
  "playPause",
  "play",
  "pause",
  "next",
  "previous",
  "powerOn",
  "powerOff",
].map((name) => fc.record({ ...actionBaseArbitraries, name: fc.constant(name) }));

const sidecarFrameArbitrary = fc.oneof(
  fc.record({
    v: fc.constant(PROTOCOL_VERSION),
    type: fc.constant("hello"),
    token: nonEmptyStringArbitrary,
    protocol: fc.constant(1),
  }),
  ...bareActionArbitraries,
  fc.record({
    ...actionBaseArbitraries,
    name: fc.constant("setVolume"),
    value: volumeArbitrary,
  }),
  fc.record({
    ...actionBaseArbitraries,
    name: fc.constant("setMuted"),
    value: fc.boolean(),
  }),
  fc.record({
    ...actionBaseArbitraries,
    name: fc.constant("custom"),
    key: customKeyArbitrary,
    on: fc.boolean(),
  }),
  fc.record({
    v: fc.constant(PROTOCOL_VERSION),
    type: fc.constant("pairing"),
    qrPayload: fc
      .tuple(fc.constant("MT:"), fc.string())
      .map(([prefix, payload]) => prefix + payload),
    manualCode: nonEmptyStringArbitrary,
  }),
  fc.constantFrom(
    {
      v: PROTOCOL_VERSION,
      type: "matterStatus",
      commissioned: false,
      advertisement: "checking",
    },
    {
      v: PROTOCOL_VERSION,
      type: "matterStatus",
      commissioned: false,
      advertisement: "visible",
    },
    {
      v: PROTOCOL_VERSION,
      type: "matterStatus",
      commissioned: false,
      advertisement: "missing",
    },
    {
      v: PROTOCOL_VERSION,
      type: "matterStatus",
      commissioned: true,
      advertisement: "notApplicable",
    },
  ),
);

const trayFrameArbitrary = fc.oneof(
  fc.record({
    v: fc.constant(PROTOCOL_VERSION),
    type: fc.constant("ack"),
    id: uuidArbitrary,
    ok: fc.constant(true),
  }),
  fc.record({
    v: fc.constant(PROTOCOL_VERSION),
    type: fc.constant("ack"),
    id: uuidArbitrary,
    ok: fc.constant(false),
  }),
  fc.record({
    v: fc.constant(PROTOCOL_VERSION),
    type: fc.constant("ack"),
    id: uuidArbitrary,
    ok: fc.constant(false),
    error: fc.string(),
  }),
  fc.record({
    v: fc.constant(PROTOCOL_VERSION),
    type: fc.constant("state"),
    volume: volumeArbitrary,
    muted: fc.boolean(),
  }),
);

function throughJson(value: unknown): unknown {
  const parsed: unknown = JSON.parse(JSON.stringify(value));
  return parsed;
}

function withoutField(value: object, field: string): object {
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== field));
}

function requiredFields(value: object): string[] {
  return Object.keys(value).filter((key) => key !== "error");
}

describe("IPC protocol properties", () => {
  it("accepts and JSON-round-trips every valid sidecar frame family", () => {
    fc.assert(
      fc.property(sidecarFrameArbitrary, (frame) => {
        const result = parseSidecarFrame(throughJson(frame));
        expect(result.success).toBe(true);
        if (result.success) expect(result.data).toEqual(frame);
      }),
      PROPERTY_OPTIONS,
    );
  });

  it("accepts and JSON-round-trips every valid tray frame family", () => {
    fc.assert(
      fc.property(trayFrameArbitrary, (frame) => {
        const result = parseTrayFrame(throughJson(frame));
        expect(result.success).toBe(true);
        if (result.success) expect(result.data).toEqual(frame);
      }),
      PROPERTY_OPTIONS,
    );
  });

  it("rejects every valid frame after a required field is removed", () => {
    fc.assert(
      fc.property(fc.oneof(sidecarFrameArbitrary, trayFrameArbitrary), (frame) => {
        const fields = requiredFields(frame);
        expect(fields.length).toBeGreaterThan(0);
        const parser =
          frame.type === "ack" || frame.type === "state" ? parseTrayFrame : parseSidecarFrame;
        for (const field of fields) {
          expect(parser(withoutField(frame, field)).success).toBe(false);
        }
      }),
      PROPERTY_OPTIONS,
    );
  });

  it("rejects every valid frame after a required field gets the wrong type", () => {
    fc.assert(
      fc.property(fc.oneof(sidecarFrameArbitrary, trayFrameArbitrary), (frame) => {
        const fields = requiredFields(frame);
        expect(fields.length).toBeGreaterThan(0);
        const parser =
          frame.type === "ack" || frame.type === "state" ? parseTrayFrame : parseSidecarFrame;
        const record = frame as Record<string, unknown>;
        for (const field of fields) {
          // A primitive of a different type catches widened unions; an object
          // catches fields loosened to unknown.
          const mismatched = typeof record[field] === "string" ? 1 : "x";
          expect(parser({ ...frame, [field]: mismatched }).success).toBe(false);
          expect(parser({ ...frame, [field]: { wrongType: true } }).success).toBe(false);
        }
      }),
      PROPERTY_OPTIONS,
    );
  });

  it("rejects unknown fields and the wrong message revision on every strict frame", () => {
    fc.assert(
      fc.property(fc.oneof(sidecarFrameArbitrary, trayFrameArbitrary), (frame) => {
        const parser =
          frame.type === "ack" || frame.type === "state" ? parseTrayFrame : parseSidecarFrame;
        expect(parser({ ...frame, unknownField: true }).success).toBe(false);
        expect(parser({ ...frame, v: PROTOCOL_VERSION + 1 }).success).toBe(false);
      }),
      PROPERTY_OPTIONS,
    );
  });

  it("rejects unknown enum values, inconsistent lifecycle state, and a wrong hello protocol", () => {
    fc.assert(
      fc.property(uuidArbitrary, nonEmptyStringArbitrary, (id, token) => {
        expect(
          parseSidecarFrame({
            v: PROTOCOL_VERSION,
            type: "action",
            id,
            name: "unknown-action",
          }).success,
        ).toBe(false);
        expect(
          MatterStatusFrameSchema.safeParse({
            v: PROTOCOL_VERSION,
            type: "matterStatus",
            commissioned: false,
            advertisement: "unknown-advertisement",
          }).success,
        ).toBe(false);
        expect(
          parseSidecarFrame({
            v: PROTOCOL_VERSION,
            type: "matterStatus",
            commissioned: true,
            advertisement: "visible",
          }).success,
        ).toBe(false);
        expect(
          parseSidecarFrame({
            v: PROTOCOL_VERSION,
            type: "matterStatus",
            commissioned: false,
            advertisement: "notApplicable",
          }).success,
        ).toBe(false);
        expect(
          parseSidecarFrame({
            v: PROTOCOL_VERSION,
            type: "hello",
            token,
            protocol: 2,
          }).success,
        ).toBe(false);
      }),
      PROPERTY_OPTIONS,
    );
  });

  // BLUEPRINT §2.3 fixes volume to integers 0..100 (normative). The edges are
  // asserted as literals so a loosened schema bound fails here; generated
  // values outside the range and non-integers cover the rest.
  const setVolumeFrame = (id: string, value: number) => ({
    v: PROTOCOL_VERSION,
    type: "action",
    id,
    name: "setVolume",
    value,
  });
  const stateFrame = (volume: number, muted: boolean) => ({
    v: PROTOCOL_VERSION,
    type: "state",
    volume,
    muted,
  });

  it("accepts the normative volume edges 0 and 100 and rejects -1 and 101", () => {
    for (const value of [0, 100]) {
      expect(ActionFrameSchema.safeParse(setVolumeFrame(FIXED_ACTION_ID, value)).success).toBe(
        true,
      );
      expect(parseTrayFrame(stateFrame(value, false)).success).toBe(true);
    }
    for (const value of [-1, 101]) {
      expect(ActionFrameSchema.safeParse(setVolumeFrame(FIXED_ACTION_ID, value)).success).toBe(
        false,
      );
      expect(parseTrayFrame(stateFrame(value, false)).success).toBe(false);
    }
  });

  it("rejects out-of-range and fractional volumes", () => {
    const invalidVolume = fc.oneof(
      fc.integer({ min: 101 }),
      fc.integer({ max: -1 }),
      fc.double({ min: -1000, max: 1000, noNaN: true }).filter((value) => !Number.isInteger(value)),
      fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY),
    );
    fc.assert(
      fc.property(uuidArbitrary, fc.boolean(), invalidVolume, (id, muted, value) => {
        expect(ActionFrameSchema.safeParse(setVolumeFrame(id, value)).success).toBe(false);
        expect(parseTrayFrame(stateFrame(value, muted)).success).toBe(false);
      }),
      PROPERTY_OPTIONS,
    );
  });

  it("rejects custom keys beyond the exported schema bound", () => {
    fc.assert(
      fc.property(uuidArbitrary, fc.boolean(), (id, on) => {
        expect(
          parseSidecarFrame({
            v: PROTOCOL_VERSION,
            type: "action",
            id,
            name: "custom",
            key: "k".repeat(CUSTOM_KEY_MAX_LENGTH + 1),
            on,
          }).success,
        ).toBe(false);
      }),
      PROPERTY_OPTIONS,
    );
  });

  it("returns a failure without throwing for arbitrary JSON values", () => {
    fc.assert(
      fc.property(fc.jsonValue(), (value) => {
        expect(() => parseSidecarFrame(value)).not.toThrow();
        expect(parseSidecarFrame(value).success).toBe(false);
        expect(() => parseTrayFrame(value)).not.toThrow();
        expect(parseTrayFrame(value).success).toBe(false);
      }),
      PROPERTY_OPTIONS,
    );
  });
});
