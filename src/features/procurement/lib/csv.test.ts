import { describe, expect, it } from "vitest";
import { parseCsv, parseYesNo } from "./csv";

describe("parseCsv", () => {
  it("parses headers, quotes and CRLF", () => {
    const { headers, rows } = parseCsv('﻿Item Code,Name\r\nGI-1,"Wire, 2.5 ""mm"""\r\n\r\nGI-2,Coil\n');
    expect(headers).toEqual(["item_code", "name"]);
    expect(rows).toEqual([{ item_code: "GI-1", name: 'Wire, 2.5 "mm"' }, { item_code: "GI-2", name: "Coil" }]);
  });
  it("fills missing trailing cells", () => {
    expect(parseCsv("a,b\n1").rows).toEqual([{ a: "1", b: "" }]);
  });
  it("reads yes/no flags", () => {
    expect(parseYesNo("Yes")).toBe(true);
    expect(parseYesNo("0")).toBe(false);
  });
});
