import fc from "fast-check";
import {expect, it} from "vitest";
import {addToDraw, insertIntoDraw, privateJoins, type JoinPrivacy} from "../../src/server/draw/repair";
import {drawRules, solveDraw, validPairs, type DrawPerson, type Pairs} from "../../src/server/draw/solver";
import {modelOneLoop} from "../helpers/possible-draws";

const person = (id: string, householdId: string | null = null, helperId: string | null = null): DrawPerson =>
  ({id, householdId, helperId});

function changedGivers(people: readonly DrawPerson[], previous: Pairs, joining: string, pairs: Pairs) {
  return people.map(({id}) => id).filter((id) => id === joining || pairs.get(id) !== previous.get(id));
}

/**
 * Written apart from the solver: every way the draw could have come out (`support`) is checked from the side of
 * each person who sees a change. They see their own match and those of the people they help; organizers also see
 * how many changed and whether the draw is one loop. A leak is a changed giver whose new person is the same in
 * every outcome that looks the same to them.
 */
function joinLeaks(
  people: readonly DrawPerson[], previous: Pairs, joining: string, support: readonly Pairs[], organizers: readonly string[],
) {
  const owner = new Map(people.map(({id, helperId}) => [id, helperId ?? id]));
  const leaks = new Set<string>();
  for (const actual of support) {
    const changed = changedGivers(people, previous, joining, actual);
    for (const viewer of new Set([...changed.map((id) => owner.get(id)!), ...organizers])) {
      const own = people.map(({id}) => id).filter((id) => owner.get(id) === viewer);
      const look = (pairs: Pairs) => JSON.stringify([
        own.map((id) => pairs.get(id)),
        organizers.includes(viewer) ? [changedGivers(people, previous, joining, pairs).length, modelOneLoop(pairs)] : null,
      ]);
      const alike = support.filter((pairs) => look(pairs) === look(actual));
      for (const giver of changed) {
        if (own.includes(giver)) continue;
        if (new Set(alike.map((pairs) => pairs.get(giver))).size === 1) {
          leaks.add(`${viewer} can tell ${giver} has ${actual.get(giver)}`);
        }
      }
    }
  }
  return [...leaks];
}

// The QA family: Marco, Lucia and Tomás share a house, and Lucia helps Tomás. Elena organizes and adds Pablo.
const ortega = [
  person("Elena"), person("Marco", "ortega"), person("Lucia", "ortega"), person("Tomas", "ortega", "Lucia"),
  person("Diego"), person("Sofia"), person("Rosa"),
];
const loop = ["Elena", "Marco", "Sofia", "Lucia", "Diego", "Tomas", "Rosa"];
const ortegaDraw = new Map(loop.map((id, index) => [id, loop[(index + 1) % loop.length]]));
const withPablo = [...ortega, person("Pablo")];
const elenaAdds: JoinPrivacy = {organizers: ["Elena"], seenGivers: [], questionGivers: [], keep: ["Elena"]};

it("would leak the late joiner's person through a one-giver insertion (the QA finding)", () => {
  const rules = drawRules(withPablo, []);
  const insertions = [...ortegaDraw].flatMap(([giver, recipient]) => {
    const pairs = new Map(ortegaDraw).set(giver, "Pablo").set("Pablo", recipient);
    return validPairs(rules, pairs) ? [pairs] : [];
  });
  expect(insertions.length).toBeGreaterThan(1);
  expect(joinLeaks(withPablo, ortegaDraw, "Pablo", insertions, ["Elena"]))
    .toContain("Elena can tell Pablo has Marco");
  // the old insertion is still the fallback the organizer accepts knowingly, and it spares the organizer
  for (let attempt = 0; attempt < 20; attempt++) {
    const fallback = insertIntoDraw(rules, ortegaDraw, "Pablo", ["Elena"])!;
    expect(fallback.get("Elena")).toBe("Marco");
    expect(changedGivers(ortega, ortegaDraw, "Pablo", fallback)).toHaveLength(1);
  }
});

it("would still leak through a two-giver change, so a late join changes at least three", () => {
  const rules = drawRules(withPablo, []);
  const twoChanges = loop.flatMap((first) => loop.flatMap((second) => {
    if (first === second) return [];
    // first gets Pablo, Pablo gets second's old person, second gets first's old person
    const pairs = new Map(ortegaDraw).set(first, "Pablo").set("Pablo", ortegaDraw.get(second)!)
      .set(second, ortegaDraw.get(first)!);
    return validPairs(rules, pairs) ? [pairs] : [];
  }));
  expect(twoChanges.length).toBeGreaterThan(1);
  expect(joinLeaks(withPablo, ortegaDraw, "Pablo", twoChanges, ["Elena"]).length).toBeGreaterThan(0);
});

it("adds Pablo so that no affected giver can work out another match, leaving the organizer alone", () => {
  const rules = drawRules(withPablo, []);
  const support = privateJoins(rules, ortegaDraw, "Pablo", elenaAdds)!;
  expect(support.length).toBeGreaterThan(1);
  for (const pairs of support) {
    expect(validPairs(rules, pairs)).toBe(true);
    expect(pairs.get("Elena")).toBe("Marco");
    expect(changedGivers(ortega, ortegaDraw, "Pablo", pairs)).toHaveLength(3);
  }
  expect(joinLeaks(withPablo, ortegaDraw, "Pablo", support, ["Elena"])).toEqual([]);
  const keys = new Set(support.map((pairs) => JSON.stringify([...pairs])));
  for (let attempt = 0; attempt < 20; attempt++) {
    expect(keys.has(JSON.stringify([...addToDraw(rules, ortegaDraw, "Pablo", elenaAdds)!]))).toBe(true);
  }
});

it("keeps every match private for helpers, houses and co-organizers in other families", () => {
  const families: {people: DrawPerson[]; draw: string[]; organizers: string[]}[] = [
    {people: ["A", "B", "C", "D"].map((id) => person(id)), draw: ["A", "B", "C", "D"], organizers: ["A"]},
    {
      people: [person("A"), person("B", "h"), person("C", "h"), person("D", null, "B"), person("E"), person("F"), person("G")],
      draw: ["A", "B", "F", "C", "D", "E", "G"], organizers: ["A", "F"],
    },
    {
      people: [person("A", "x"), person("B", "x"), person("C", "y"), person("D", "y"), person("E"), person("F"), person("G")],
      draw: ["A", "C", "E", "B", "D", "F", "G"], organizers: ["E"],
    },
  ];
  for (const {people, draw, organizers} of families) {
    const all = [...people, person("N", "x")];
    const previous = new Map(draw.map((id, index) => [id, draw[(index + 1) % draw.length]]));
    const support = privateJoins(drawRules(all, []), previous, "N", {
      organizers, seenGivers: [], questionGivers: [], keep: [organizers[0]],
    });
    expect(support).not.toBeNull();
    for (const pairs of support!) expect(changedGivers(people, previous, "N", pairs).length).toBeGreaterThanOrEqual(3);
    expect(joinLeaks(all, previous, "N", support!, organizers)).toEqual([]);
  }
});

it("finds no private change when the houses leave too few choices", () => {
  const people = [person("A", "x"), person("B", "x"), person("C", "y"), person("D", "y"), person("N")];
  const previous = new Map([["A", "C"], ["C", "B"], ["B", "D"], ["D", "A"]]);
  const rules = drawRules(people, []);
  expect(privateJoins(rules, previous, "N", {organizers: ["A"], seenGivers: [], questionGivers: []})).toBeNull();
  expect(addToDraw(rules, previous, "N", {organizers: ["A"], seenGivers: [], questionGivers: []})).toBeNull();
  expect(validPairs(rules, insertIntoDraw(rules, previous, "N")!)).toBe(true);
});

it("adds a late joiner to a family of sixty quickly", () => {
  const ids = Array.from({length: 59}, (_, index) => `p${index}`);
  const people = [...ids.map((id, index) => person(id, `house${Math.floor(index / 3)}`)), person("N")];
  const previous = solveDraw(drawRules(people.slice(0, -1), []))!;
  const rules = drawRules(people, []);
  const started = performance.now();
  const next = addToDraw(rules, previous, "N", {
    organizers: ["p0", "p1"], seenGivers: ids.slice(0, 30), questionGivers: ids.slice(0, 10), keep: ["p0"],
  }, () => {
    if (performance.now() - started > 1500) throw new Error("Late join exceeded its budget");
  });
  expect(validPairs(rules, next!)).toBe(true);
  expect(next!.get("p0")).toBe(previous.get("p0"));
  expect(changedGivers(people, previous, "N", next!)).toHaveLength(4);
});

it("keeps generated families valid when a late joiner is added privately", () => {
  fc.assert(fc.property(
    fc.array(fc.record({household: fc.integer({min: 0, max: 4}), helper: fc.integer({min: 0, max: 12})}), {minLength: 4, maxLength: 10}),
    (profiles) => {
      const all = profiles.map(({household, helper}, index) => person(
        String(index), household < 2 ? null : String(household), helper >= 9 || helper === index ? null : String(helper),
      ));
      const previous = solveDraw(drawRules(all.slice(0, -1), []));
      if (!previous) return true;
      const rules = drawRules(all, []);
      const joining = all.at(-1)!.id;
      const next = addToDraw(rules, previous, joining, {organizers: ["0"], seenGivers: [], questionGivers: [], keep: ["0"]});
      if (!next) return true;
      return validPairs(rules, next) && changedGivers(all, previous, joining, next).length >= 4;
    },
  ), {numRuns: 400, seed: 1125});
});
