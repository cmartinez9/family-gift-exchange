// @vitest-environment jsdom
import {act} from "react";
import {createRoot, type Root} from "react-dom/client";
import {afterEach, beforeEach, expect, it, vi} from "vitest";
import {RememberIconSignIn} from "../../src/components/home-screen/remember-icon-sign-in";
import {rememberIconSignIn} from "../../src/components/home-screen/actions";
import {isStandalone} from "../../src/components/home-screen/install-state";

const navigation = vi.hoisted(() => ({pathname: "/en", router: {refresh: vi.fn()}}));
vi.mock("next/navigation", () => ({usePathname: () => navigation.pathname, useRouter: () => navigation.router}));
vi.mock("@/components/home-screen/actions", () => ({rememberIconSignIn: vi.fn()}));
vi.mock("@/components/home-screen/install-state", () => ({isStandalone: vi.fn()}));

let container: HTMLDivElement;
let root: Root;

async function render(sessionId: string | null) {
  await act(async () => root.render(<RememberIconSignIn sessionId={sessionId} />));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  navigation.pathname = "/en";
  navigation.router.refresh.mockReset();
  vi.mocked(isStandalone).mockReset().mockReturnValue(true);
  vi.mocked(rememberIconSignIn).mockReset().mockResolvedValue("changed");
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("records each signed-in session after sign-out and another sign-in at the same URL", async () => {
  await render("marisol-session");
  expect(rememberIconSignIn).toHaveBeenCalledOnce();
  expect(navigation.router.refresh).toHaveBeenCalledOnce();

  await render(null);
  expect(rememberIconSignIn).toHaveBeenCalledOnce();
  await render("tomas-session");
  expect(rememberIconSignIn).toHaveBeenCalledTimes(2);
  expect(navigation.router.refresh).toHaveBeenCalledTimes(2);
});

it("records a same-URL Face ID sign-in when the session arrives", async () => {
  await render(null);
  expect(rememberIconSignIn).not.toHaveBeenCalled();
  await render("marisol-face-id-session");
  expect(rememberIconSignIn).toHaveBeenCalledOnce();
  expect(navigation.router.refresh).toHaveBeenCalledOnce();
});

it("records a session once across navigation, including while its save is pending", async () => {
  const saved = Promise.withResolvers<"stored">();
  vi.mocked(rememberIconSignIn).mockReturnValueOnce(saved.promise);
  await render("marisol-session");
  navigation.pathname = "/en/account";
  await render("marisol-session");
  expect(rememberIconSignIn).toHaveBeenCalledOnce();
  await act(async () => saved.resolve("stored"));
  navigation.pathname = "/en";
  await render("marisol-session");
  expect(rememberIconSignIn).toHaveBeenCalledOnce();
  expect(navigation.router.refresh).not.toHaveBeenCalled();
});

it("does nothing in a browser tab", async () => {
  vi.mocked(isStandalone).mockReturnValue(false);
  await render("marisol-session");
  expect(rememberIconSignIn).not.toHaveBeenCalled();
});

it("allows a failed save to retry on later navigation", async () => {
  vi.mocked(rememberIconSignIn).mockRejectedValueOnce(new Error("offline"));
  await render("marisol-session");
  expect(navigation.router.refresh).not.toHaveBeenCalled();
  navigation.pathname = "/en/account";
  await render("marisol-session");
  expect(rememberIconSignIn).toHaveBeenCalledTimes(2);
});

it("does not refresh for a previous session's delayed save", async () => {
  const saved = Promise.withResolvers<"changed">();
  vi.mocked(rememberIconSignIn).mockReturnValueOnce(saved.promise);
  await render("marisol-session");
  await render("tomas-session");
  expect(rememberIconSignIn).toHaveBeenCalledTimes(2);
  expect(navigation.router.refresh).toHaveBeenCalledOnce();
  await act(async () => saved.resolve("changed"));
  expect(navigation.router.refresh).toHaveBeenCalledOnce();
});
