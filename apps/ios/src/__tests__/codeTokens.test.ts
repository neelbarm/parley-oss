// Ownership: code colouriser — language from a fence word or a file extension, no colour without a language, strings stay plain, tokens merge.
import { languageFor, tokenizeCode } from "../components/markdown/codeTokens";

const kinds = (code: string, info?: string) => tokenizeCode(code, info)[0]!.map((t) => `${t.kind}:${t.text}`);

describe("tokenizeCode", () => {
  it("reads the language from a document title's extension", () => {
    expect(languageFor("nightly-backup.sh")).toBe("sh");
    expect(languageFor("sh")).toBe("sh");
    expect(languageFor("notes.txt")).toBe("");
    expect(kinds("echo hi # note", "nightly-backup.sh")).toEqual(["keyword:echo", "plain: hi ", "comment:# note"]);
  });

  it("colours nothing when there is no language (English words are not keywords)", () => {
    expect(kinds("this is in and of it")).toEqual(["plain:this is in and of it"]);
    expect(kinds("# heading", "")).toEqual(["plain:# heading"]);
  });

  it("keeps keywords inside strings plain and merges neighbours", () => {
    expect(kinds('const a = "if and or"', "ts")).toEqual(["keyword:const", "plain: a = \"if and or\""]);
    expect(kinds("foo bar baz", "ts")).toEqual(["plain:foo bar baz"]);
  });

  it("does not treat // inside a hash-comment language as a comment", () => {
    expect(kinds("curl http://x # c", "sh")).toEqual(["plain:curl http://x ", "comment:# c"]);
  });
});
