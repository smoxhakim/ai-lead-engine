import { describe, expect, it } from "vitest";
import {
  fromStoredFingerprint,
  hammingDistance,
  isNearDuplicate,
  textFingerprint,
  toStoredFingerprint,
  tokenize,
} from "@/lib/dedupe";

const post =
  "Clearing out my late father's garage in Quincy. Old tools, broken shelving, paint cans and a lawn mower. Probably a full pickup load or two, need it gone before the house sale.";

describe("text fingerprints", () => {
  it("normalizes case, punctuation and URLs", () => {
    expect(tokenize("Need a COUCH removed!! https://x.test/a?b=c  ASAP")).toEqual(["need", "a", "couch", "removed", "asap"]);
  });

  it("treats reposts with trivial edits as near-duplicates", () => {
    const original = textFingerprint(post);
    const repost = textFingerprint(post.toUpperCase().replace(/\./g, "!") + " https://example.test/repost");
    const titled = textFingerprint(`Garage cleanout -- looking for quotes!! ${post}`);
    const edited = textFingerprint(post.replace("lawn mower", "lawnmower"));
    expect(hammingDistance(original.hash, repost.hash)).toBe(0);
    expect(isNearDuplicate(edited, original)).toBe(true);
    expect(isNearDuplicate(titled, original)).toBe(true);
  });

  it("keeps different posts apart", () => {
    const base = textFingerprint(post);
    for (const other of [
      "Office in Woburn relocating, need twenty old desks and cubicle panels removed by the end of the month, commercial job.",
      "Clearing out my late mother's basement in Quincy. Old furniture, boxes of books, a broken treadmill. Probably one truck load.",
      "Need a garage cleanout in Medford, mostly old bikes and boxes, two car garage, flexible timing.",
    ]) {
      expect(isNearDuplicate(textFingerprint(other), base)).toBe(false);
    }
  });

  it("only accepts identical fingerprints for very short texts", () => {
    const a = textFingerprint("need couch removed");
    expect(isNearDuplicate(a, textFingerprint("Need couch removed!"))).toBe(true);
    expect(isNearDuplicate(a, textFingerprint("need fridge removed"))).toBe(false);
  });

  it("round-trips through signed BIGINT storage", () => {
    const { hash } = textFingerprint(post);
    const stored = toStoredFingerprint(hash);
    expect(stored).toBeGreaterThanOrEqual(-(2n ** 63n));
    expect(stored).toBeLessThan(2n ** 63n);
    expect(fromStoredFingerprint(stored)).toBe(hash);
  });
});
