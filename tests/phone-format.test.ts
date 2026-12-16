import { describe, it, expect } from "vitest";
import {
  formatPhoneNumber,
  countDigitsBefore,
  caretAfterDigits,
  PHONE_COUNTRIES,
} from "../src/lib/phone-format";

describe("Phone number formatting and country detection", () => {
  it("formats Chilean numbers correctly (+56 9 ...)", () => {
    const res = formatPhoneNumber("+56990020089");
    expect(res.country?.code).toBe("56");
    expect(res.formatted).toBe("+56 9 9002 0089");
  });

  it("formats Argentine numbers correctly (+54 ...)", () => {
    const res = formatPhoneNumber("5491123456789");
    expect(res.country?.code).toBe("54");
    expect(res.formatted.startsWith("+54")).toBe(true);
  });

  it("formats Peruvian numbers correctly (+51 ...)", () => {
    const res = formatPhoneNumber("51912345678");
    expect(res.country?.code).toBe("51");
    expect(res.formatted).toBe("+51 9 1234 5678");
  });

  it("handles empty or non-digit input cleanly", () => {
    expect(formatPhoneNumber("").formatted).toBe("+");
    expect(formatPhoneNumber("   ").formatted).toBe("+");
  });

  it("calculates caret position accurately", () => {
    const raw = "+56 9 9002 0089";
    const digitsBefore5 = countDigitsBefore(raw, 5); // "+56 9" -> 3 digits
    expect(digitsBefore5).toBe(3);

    const caretPos = caretAfterDigits(raw, 3);
    expect(caretPos).toBeGreaterThanOrEqual(4);
  });
});
