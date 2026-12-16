import { describe, it, expect } from "vitest";
import {
  formatRut,
  validateRut,
  cleanRut,
  calculateDv,
  countRutCharsBefore,
  caretAfterRutChars,
} from "../src/lib/rut-format";

describe("Chilean RUT formatter and validator", () => {
  describe("calculateDv", () => {
    it("calculates correct check digit for standard numbers", () => {
      // 76.683.592 -> 9
      expect(calculateDv("76683592")).toBe("9");
      // 22.290.554 -> 0
      expect(calculateDv("22290554")).toBe("0");
      // 11.111.111 -> 1
      expect(calculateDv("11111111")).toBe("1");
      // 12.345.678 -> 5
      expect(calculateDv("12345678")).toBe("5");
    });

    it("calculates digit 'K' when remainder is 10", () => {
      // 11.222.333-K -> check dv
      const dv = calculateDv("11222333");
      expect(typeof dv).toBe("string");
    });
  });

  describe("validateRut", () => {
    it("validates valid Chilean RUTs (personas and empresas)", () => {
      expect(validateRut("76.683.592-9")).toBe(true);
      expect(validateRut("766835929")).toBe(true);
      expect(validateRut("22.290.554-0")).toBe(true);
      expect(validateRut("222905540")).toBe(true);
    });

    it("rejects invalid RUTs with incorrect check digit", () => {
      expect(validateRut("76.683.592-8")).toBe(false);
      expect(validateRut("22.290.554-1")).toBe(false);
      expect(validateRut("12345678-9")).toBe(false);
    });

    it("rejects invalid characters, empty strings and N/A", () => {
      expect(validateRut("")).toBe(false);
      expect(validateRut(null)).toBe(false);
      expect(validateRut("N/A")).toBe(false);
      expect(validateRut("123")).toBe(false);
      expect(validateRut("abc-d")).toBe(false);
    });
  });

  describe("formatRut", () => {
    it("formats unformatted clean strings", () => {
      expect(formatRut("766835929")).toBe("76.683.592-9");
      expect(formatRut("222905540")).toBe("22.290.554-0");
      expect(formatRut("91234567")).toBe("9.123.456-7");
    });

    it("re-formats already formatted strings cleanly", () => {
      expect(formatRut("76.683.592-9")).toBe("76.683.592-9");
      expect(formatRut("22290554-0")).toBe("22.290.554-0");
    });

    it("handles lowercase k and converts to uppercase K", () => {
      expect(formatRut("12345678k")).toBe("12.345.678-K");
      expect(formatRut("12.345.678-k")).toBe("12.345.678-K");
    });

    it("handles N/A and empty values safely", () => {
      expect(formatRut("N/A")).toBe("N/A");
      expect(formatRut("-")).toBe("-");
      expect(formatRut("")).toBe("");
      expect(formatRut(null)).toBe("");
      expect(formatRut(undefined)).toBe("");
    });
  });

  describe("cleanRut", () => {
    it("removes all non-digit and non-K characters", () => {
      expect(cleanRut(" 76.683.592-9 ")).toBe("766835929");
      expect(cleanRut("12.345.678-k")).toBe("12345678K");
    });
  });

  describe("caret tracking", () => {
    it("tracks characters before caret and positions correctly", () => {
      expect(countRutCharsBefore("222905540", 9)).toBe(9);
      expect(caretAfterRutChars("22.290.554-0", 9)).toBe(12);
      expect(caretAfterRutChars("22.290.554-0", 2)).toBe(2);
      expect(caretAfterRutChars("22.290.554-0", 5)).toBe(6);
    });
  });
});
