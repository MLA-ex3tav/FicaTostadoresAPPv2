import { describe, it, expect } from "vitest";
import {
  emailLocalPart,
  suggestEmailDomains,
  buildEmailSuggestion,
  needsEmailDomainCompletion,
  isValidEmail,
} from "../src/lib/email-format";

describe("Email formatting and domain autocomplete", () => {
  it("extracts local part before @ correctly", () => {
    expect(emailLocalPart("contacto@tostadoresfica.cl")).toBe("contacto");
    expect(emailLocalPart("ventas@")).toBe("ventas");
    expect(emailLocalPart("sin-arroba")).toBe("sin-arroba");
  });

  it("suggests email domains based on partial input", () => {
    const suggestions = suggestEmailDomains("juan@gm");
    expect(suggestions).toContain("gmail.com");
    expect(suggestions).toContain("gmail.cl");

    const outlook = suggestEmailDomains("empresa@out");
    expect(outlook).toContain("outlook.com");
  });

  it("builds clean email suggestions", () => {
    const res = buildEmailSuggestion("juan.perez@g", "gmail.com");
    expect(res).toEqual({
      domain: "gmail.com",
      full: "juan.perez@gmail.com",
      local: "juan.perez",
    });
  });

  it("determines accurately when domain completion is needed", () => {
    // When typing username only without @, no completion needed
    expect(needsEmailDomainCompletion("juan")).toBe(false);

    // When typing @ without domain, completion IS needed
    expect(needsEmailDomainCompletion("juan@")).toBe(true);

    // When typing @gm, completion IS needed
    expect(needsEmailDomainCompletion("juan@gm")).toBe(true);
    expect(needsEmailDomainCompletion("juan@out")).toBe(true);

    // When already completed with full known domain, NO completion needed
    expect(needsEmailDomainCompletion("juan@gmail.com")).toBe(false);

    // When typing multiple @, NO completion needed
    expect(needsEmailDomainCompletion("juan@@gm")).toBe(false);
  });

  it("validates email addresses and allows empty values", () => {
    expect(isValidEmail("")).toBe(true);
    expect(isValidEmail("  ")).toBe(true);
    expect(isValidEmail("contacto@tostadoresfica.cl")).toBe(true);
    expect(isValidEmail("juan.perez+ventas@gmail.com")).toBe(true);
    expect(isValidEmail("juan@")).toBe(false);
    expect(isValidEmail("@gmail.com")).toBe(false);
    expect(isValidEmail("juan@gmail")).toBe(false);
    expect(isValidEmail("juan@@gmail.com")).toBe(false);
    expect(isValidEmail("juan gmail.com")).toBe(false);
    expect(isValidEmail("juan@gmail.c")).toBe(false);
  });
});
