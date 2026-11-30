import {beforeEach, expect, test} from "vitest";
import {backFrom, markTrail, readTrail, resetTrail, trailUrl} from "../../src/components/ui/back-trail";

const scope = "en|rosa|rosa";
const family = {href: "/lists", label: "Family"};

function mark(kind: "tab" | "push" | "root", url: string, name?: string, as = scope) {
  markTrail(as, kind, url, name);
}

function back(url: string, fallback = family, as = scope) {
  return backFrom(readTrail(), as, url, fallback);
}

beforeEach(resetTrail);

test("with no screen before it, back goes to the parent the page names", () => {
  expect(back("/lists/ana")).toEqual(family);
});

test("from Home, a person's list goes back to Home", () => {
  mark("tab", "/", "Home");
  expect(back("/lists/ana")).toEqual({href: "/", label: "Home"});
  mark("push", "/lists/ana", "Ana’s list");
  expect(back("/lists/ana")).toEqual({href: "/", label: "Home"});
});

test("from Family, a person's list goes back to Family", () => {
  mark("tab", "/lists", "Family");
  mark("push", "/lists/ana", "Ana’s list");
  expect(back("/lists/ana", {href: "/lists", label: "Family"})).toEqual({href: "/lists", label: "Family"});
});

test("coming back down the trail cuts it, so each screen keeps its own way back", () => {
  mark("tab", "/", "Home");
  mark("push", "/account", "You");
  mark("push", "/notifications", "Notices");
  expect(back("/notifications")).toEqual({href: "/account", label: "You"});
  mark("push", "/account", "You");
  expect(back("/account")).toEqual({href: "/", label: "Home"});
  // the notices are no longer under anything once you have left them
  expect(back("/notifications")).toEqual({href: "/account", label: "You"});
});

test("a tab starts the trail over", () => {
  mark("tab", "/", "Home");
  mark("push", "/account", "You");
  mark("tab", "/lists", "Family");
  mark("push", "/lists/ana", "Ana’s list");
  expect(back("/lists/ana")).toEqual({href: "/lists", label: "Family"});
});

test("a screen that gave no name, or a step that is over, is never a way back", () => {
  mark("tab", "/", "Home");
  mark("push", "/exchanges");
  expect(back("/exchanges/new", {href: "/exchanges", label: "Exchanges"})).toEqual({href: "/exchanges", label: "Exchanges"});
  mark("tab", "/", "Home");
  mark("root", "/welcome");
  expect(back("/lists/ana")).toEqual(family);
});

test("the trail belongs to one person in one language", () => {
  mark("tab", "/lists/tito", "My list", "en|rosa|tito");
  expect(back("/account", {href: "/", label: "Home"}, "en|rosa|rosa")).toEqual({href: "/", label: "Home"});
  expect(back("/lists/tito/profile", {href: "/lists/tito", label: "Lista de Tito"}, "es|rosa|tito"))
    .toEqual({href: "/lists/tito", label: "Lista de Tito"});
  // marking as the new person drops the old trail
  mark("push", "/account", "You", "en|rosa|rosa");
  expect(back("/account", {href: "/", label: "Home"}, "en|rosa|rosa")).toEqual({href: "/", label: "Home"});
});

test("addresses drop the language and what only reported what just happened", () => {
  expect(trailUrl("/es/lists/ana", "done=saved")).toEqual({language: "es", url: "/lists/ana"});
  expect(trailUrl("/en/exchanges/x", "answer=1&fixed=1")).toEqual({language: "en", url: "/exchanges/x?answer=1"});
  expect(trailUrl("/dev/design", "")).toEqual({language: "", url: "/dev/design"});
});
