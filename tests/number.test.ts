import { describe, it, expect } from "vitest";
import { parseNumber } from "../src/lib/number";

describe("parseNumber utility", () => {
  it("handles numbers directly", () => {
    expect(parseNumber(1500000)).toBe(1500000);
    expect(parseNumber(0)).toBe(0);
    expect(parseNumber(-450)).toBe(-450);
    expect(parseNumber(12.75)).toBe(12.75);
  });

  it("handles null, undefined and empty values with fallback", () => {
    expect(parseNumber(null)).toBe(0);
    expect(parseNumber(undefined)).toBe(0);
    expect(parseNumber("")).toBe(0);
    expect(parseNumber("", 99)).toBe(99);
    expect(parseNumber("invalid", 10)).toBe(10);
  });

  it("parses CLP formatted amounts with dots and currency signs", () => {
    expect(parseNumber("$ 1.500.000")).toBe(1500000);
    expect(parseNumber("$1.250.000")).toBe(1250000);
    expect(parseNumber("1.500.000 CLP")).toBe(1500000);
    expect(parseNumber("  $ 25.000.000  ")).toBe(25000000);
  });

  it("parses international currency formats", () => {
    expect(parseNumber("1,500,000")).toBe(1500000);
    expect(parseNumber("$1,250.50")).toBe(1250.5);
    expect(parseNumber("1.500.000,50")).toBe(1500000.5);
  });

  it("parses simple numeric strings and decimals", () => {
    expect(parseNumber("3500")).toBe(3500);
    expect(parseNumber("12.5")).toBe(12.5);
    expect(parseNumber("12,5")).toBe(12.5);
  });
});
