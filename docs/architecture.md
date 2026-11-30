# Family Gift Exchange v2 architecture

## Module ownership

| Phase | Server entry point | Owns |
| --- | --- | --- |
| 1 | `src/server/auth/index.ts` | Sign-in, session identity, family membership, organizer and helper authorization |
| 2 | `src/server/draw/index.ts` | Constraints, draw, sealed assignments, reveal, repair, and routing questions to the assigned recipient |
| 3 | `src/server/lists/index.ts`, `link-preview/index.ts`, `claims/index.ts` | Wishlists, sizes, About me, link previews, item photos, exchange budget, claim visibility, and claim change tracking |
| 4 | `src/server/messages/index.ts` | Message templates, queue, delivery adapters, and reminders |
| Shared | `src/app`, `src/i18n`, `src/server/db` | Routing, locale setup, database connection, and shared tables |

Use named exports for domain modules and default exports where framework or tool conventions require them. Use kebab-case for file and directory names, camelCase for TypeScript fields, and snake_case for SQL. Keep domain helpers beside their entry points. Place translated routes under `src/app/[locale]`, translation messages in `messages/{en,es}.json`, and theme variables in `src/styles/tokens.css`.

## Design system

The design is "The good sweater". [`design/DESIGN.md`](../design/DESIGN.md) is the product rulebook. [`design/design.json`](../design/design.json) owns the exported color, typography, card, shadow, spacing, and motion tokens; the rulebook's `rounded` front matter owns the radii. `src/styles/tokens.css` exposes these to Tailwind. [`tests/unit/design-tokens.test.ts`](../tests/unit/design-tokens.test.ts) compiles the stylesheet and checks effective custom properties, including the rulebook's front-matter colors and radii; [`tests/unit/contrast.test.ts`](../tests/unit/contrast.test.ts) measures every text pairing against the materials it sits on.

The reusable components and motion primitives in `src/components/ui`, global tokens, self-hosted Familjen Grotesk, and the [development gallery](../README.md#run-locally) are available. Live screens use them for family creation, sign-in, onboarding (`/welcome`), account (`/account`), Home, My list, Family, Things I'm getting, helping from a relative's key, borrowed-phone onboarding, the helper handoff and shared helping banner, the notification inbox and device controls, home-screen installation help, family-chat messages, the season-close confirmation and wrap, your person, asking and answering, the organizer's setup steps and the draw, sending keys, and the season's management screens. The rulebook's remaining flows describe the product direction rather than completed screens.

Build screens with `Screen` for the ground, tab roots, pushed pages, and bottom actions. Links declare navigation motion with `AppLink`'s `transition` (`push`, `back`, `open`, `step`, `step-back`, `tab`, or `fade`); code that navigates uses `useMoveRouter`, and two views of one component use `moveView` with a keyed `Screen` each. Only forms that leave their screen name a move with `data-move`; forms that stay in place, such as the item edit sheet, omit it. Pass the form's pending state to `useFormMove` and attach its returned handler to `onSubmit`, so an action that returns without navigating releases its request after completion while requests still waiting on the server are kept. [`page-motion.ts`](../src/components/ui/motion/page-motion.ts) writes the move on `<html>` when it is asked for, and `ui.css` draws it on each `Screen`'s view transition; a `Screen` must not sit inside another element, or it does not move. See [Motion](../design/DESIGN.md#motion). The shared layout mounts `AppChrome` once for the status edge, toast and tab-bar host; see [Layout](../design/DESIGN.md#layout) for status-bar protection. The bar stays hidden until a page renders `Screen` with `tab`; once shown it stays in the page, hidden by CSS on screens without tabs, so a move away is never cut short. The gallery's PIN demo and authentication share the pure `pinProblem` rule in [`src/lib/pin-policy.ts`](../src/lib/pin-policy.ts). Familjen Grotesk is bundled in `src/styles/fonts` under the SIL Open Font License.
