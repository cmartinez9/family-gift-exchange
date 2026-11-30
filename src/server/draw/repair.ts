import {inspectDraw, minimumPeople, shuffled, validPairs, type DrawRules, type Pairs} from "./solver";

export function removeFromDraw(rules: DrawRules, pairs: Pairs, leaving: string, checkTime?: () => void): Pairs | null {
  const replacement = pairs.get(leaving);
  const predecessor = [...pairs.keys()].find((giver) => pairs.get(giver) === leaving);
  if (!replacement || !predecessor) return null;

  const updated = new Map(pairs);
  updated.delete(leaving);
  return repairDraw(rules, updated, [predecessor], checkTime);
}

export function repairDraw(
  rules: DrawRules, previous: Pairs, mustChange: readonly string[], checkTime?: () => void,
  privacy?: {observers: readonly string[]; seenGivers: readonly string[]; questionGivers: readonly string[]; fullRedraw?: boolean},
): Pairs | null {
  const {people, choices, indices} = rules;
  if (people.length < minimumPeople || mustChange.some((id) => !indices.has(id))) return null;
  const required = new Set(mustChange);
  const options = choices.map((recipients, giver) => shuffled(recipients)
    .map((recipient) => people[recipient].id)
    .filter((recipient) => !required.has(people[giver].id) || recipient !== previous.get(people[giver].id)));
  const next = new Map<string, string>();
  const used = new Set<string>();
  const observers = [...new Set(privacy?.observers)].sort();
  const questionGivers = [...new Set(privacy?.questionGivers)].sort();
  const owner = (id: string) => people[indices.get(id)!].helperId ?? id;
  const views = [...new Set(observers.map(owner))].flatMap((organizer) => {
    const accessible = observers.filter((id) => owner(id) === organizer);
    const protectedGivers = [...required].filter((id) => owner(id) !== organizer);
    if (!protectedGivers.length) return [];
    return [{
      observers: accessible,
      givers: protectedGivers,
      questionGivers: questionGivers.filter((id) => accessible.includes(id) || accessible.includes(previous.get(id)!)),
    }];
  });
  const candidates: {pairs: Pairs; observations: string[]}[] = [];
  const candidateKeys = new Set<string>();

  function accept(changed: number) {
    if (!validPairs(rules, next)) return false;
    if (!privacy || !views.length) return true;
    const key = JSON.stringify(people.map(({id}) => next.get(id)));
    if (candidateKeys.has(key)) return false;
    candidateKeys.add(key);
    const seenCount = privacy.fullRedraw ? 0 : privacy.seenGivers.filter((id) =>
      next.has(id) && next.get(id) === previous.get(id)).length;
    const oneLoop = inspectDraw(rules, next, []).oneLoop;
    candidates.push({pairs: new Map(next), observations: views.map((view) => JSON.stringify([
      privacy.fullRedraw ? null : changed, view.observers.map((id) => next.get(id)), seenCount,
      privacy.fullRedraw ? [] : view.questionGivers.map((id) => next.has(id) && next.get(id) === previous.get(id)),
      oneLoop,
    ]))});
    return true;
  }

  function choosePrivateRepair(): Pairs | null {
    let remaining = candidates;
    while (remaining.length) {
      checkTime?.();
      const groups = views.map((view, index) => {
        const observations = new Map<string, Map<string, Set<string>>>();
        for (const candidate of remaining) {
          const key = candidate.observations[index];
          const recipients = observations.get(key) ?? new Map(view.givers.map((id) => [id, new Set<string>()]));
          for (const [id, possible] of recipients) possible.add(candidate.pairs.get(id)!);
          observations.set(key, recipients);
        }
        return observations;
      });
      const safe = remaining.filter((candidate) => groups.every((group, index) =>
        [...group.get(candidate.observations[index])!.values()].every((recipients) => recipients.size > 1)));
      if (safe.length === remaining.length) return shuffled(safe)[0].pairs;
      remaining = safe;
    }
    return null;
  }

  function search(changed: number, limit: number): boolean {
    checkTime?.();
    if (next.size === people.length) return accept(changed);
    let unavoidable = 0;
    let giver: string | undefined;
    let candidates: string[] = [];
    for (const {id} of people) {
      if (next.has(id)) continue;
      const available = options[indices.get(id)!].filter((recipient) =>
        !used.has(recipient) && next.get(recipient) !== id);
      if (!available.includes(previous.get(id) ?? "")) unavoidable++;
      const withinBudget = available.filter((recipient) => changed + Number(recipient !== previous.get(id)) <= limit);
      if (!withinBudget.length) return false;
      if (giver === undefined || withinBudget.length < candidates.length) {
        giver = id;
        candidates = withinBudget;
      }
    }
    if (changed + unavoidable > limit || giver === undefined) return false;
    for (const recipient of candidates) {
      next.set(giver, recipient);
      used.add(recipient);
      if (search(changed + Number(recipient !== previous.get(giver)), limit)) return true;
      next.delete(giver);
      used.delete(recipient);
    }
    return false;
  }

  for (let count = privacy?.fullRedraw ? people.length : required.size; count <= people.length; count++) {
    candidates.length = 0;
    candidateKeys.clear();
    for (let attempt = 1; attempt <= 1024; attempt++) {
      next.clear();
      used.clear();
      for (let index = 0; index < options.length; index++) {
        const previousRecipient = previous.get(people[index].id);
        options[index] = shuffled(options[index]).sort((a, b) => privacy?.fullRedraw ? 0 :
          Number(b === previousRecipient) - Number(a === previousRecipient));
      }
      const found = search(0, count);
      if (!privacy || !views.length) {
        if (found) return new Map(next);
        break;
      }
      if (!found || attempt % 32 === 0) {
        const selected = choosePrivateRepair();
        if (selected) return selected;
      }
      if (!found) break;
    }
  }
  return null;
}

/**
 * The smallest change that adds a late joiner: one giver gets them instead of their old person, whom the joiner gets.
 * That giver can tell who the joiner has, so this is only the fallback the organizer accepts knowingly
 * (see addToDraw). Givers in `keep` change only when nobody else can.
 */
export function insertIntoDraw(rules: DrawRules, pairs: Pairs, joining: string, keep: readonly string[] = []): Pairs | null {
  const kept = new Set(keep);
  for (const [giver, recipient] of shuffled(pairs).sort(([a], [b]) => Number(kept.has(a)) - Number(kept.has(b)))) {
    const updated = new Map(pairs).set(giver, joining).set(joining, recipient);
    if (validPairs(rules, updated)) return updated;
  }
  return null;
}

export type JoinPrivacy = {
  /** Organizers and co-organizers: they also see how many changed, how many have opened, and the loop check. */
  organizers: readonly string[];
  /** Givers who have opened their current person. */
  seenGivers: readonly string[];
  /** Givers who asked their person a question; the person asked notices when those questions go away. */
  questionGivers: readonly string[];
  /** Prefer preserving these givers; retry without this restriction if the bounded search finds no private option. */
  keep?: readonly string[];
};

type JoinCandidate = ReadonlyMap<string, string>;

// D(k + 1): the ways k changed givers and the joiner can share out their freed recipients.
const joinArrangements = [1, 0, 1, 2, 9, 44, 265];
const joinCandidateBudget = 3000;
const joinMaximumChanged = 5;

function binomial(n: number, k: number) {
  let result = 1;
  for (let i = 1; i <= k; i++) result = result * (n - k + i) / i;
  return Math.round(result);
}

function* subsets<T>(pool: readonly T[], size: number, start = 0, chosen: T[] = []): Generator<T[]> {
  if (chosen.length === size) {
    yield [...chosen];
    return;
  }
  for (let i = start; i <= pool.length - (size - chosen.length); i++) {
    chosen.push(pool[i]);
    yield* subsets(pool, size, i + 1, chosen);
    chosen.pop();
  }
}

/** Enumerates valid changes within a budgeted giver pool; sampling is not an impossibility proof. */
function joinCandidates(
  rules: DrawRules, previous: Pairs, joining: string, eligible: readonly string[], size: number, checkTime?: () => void,
) {
  const {indices, choices} = rules;
  const budget = Math.max(1, Math.floor(joinCandidateBudget / joinArrangements[size + 1]));
  let width = eligible.length;
  while (width > size && binomial(width, size) > budget) width--;
  // A large family draws its candidates from a random handful of givers; not knowing which only adds doubt.
  const pool = width < eligible.length ? shuffled(eligible).slice(0, width) : eligible;
  const allowed = (giver: string, recipient: string) => choices[indices.get(giver)!].has(indices.get(recipient)!);
  const candidates: JoinCandidate[] = [];
  for (const changed of subsets(pool, size)) {
    checkTime?.();
    const givers = [...changed, joining];
    const freed = [...changed.map((giver) => previous.get(giver)!), joining];
    const next = new Map<string, string>();
    const used = new Set<string>();
    const after = (id: string) => next.get(id) ?? previous.get(id);
    const assign = (index: number) => {
      if (index === givers.length) {
        if (givers.every((giver) => after(next.get(giver)!) !== giver)) candidates.push(new Map(next));
        return;
      }
      const giver = givers[index];
      for (const recipient of freed) {
        if (used.has(recipient) || recipient === previous.get(giver) || !allowed(giver, recipient)) continue;
        next.set(giver, recipient);
        used.add(recipient);
        assign(index + 1);
        used.delete(recipient);
        next.delete(giver);
      }
    };
    assign(0);
  }
  return candidates;
}

/**
 * Keeps the candidates that tell nobody anything certain about anyone else's match.
 *
 * Each person sees their own match and those of the people they help; the person asked notices when their giver's
 * questions go away; organizers also see how many changed, how many have opened their person and whether the draw
 * is one loop. Treating every viewer as if they knew the whole previous draw, a candidate is safe when, among the
 * candidates that look the same to that viewer, every other giver who changes could still have more than one
 * person. Unsafe candidates are dropped until the rest are safe among themselves, since only those can be chosen.
 */
function choosePrivateJoin(
  rules: DrawRules, previous: Pairs, privacy: JoinPrivacy, candidates: readonly JoinCandidate[], checkTime?: () => void,
) {
  const {people, indices} = rules;
  const owner = (id: string) => people[indices.get(id)!].helperId ?? id;
  const organizers = new Set(privacy.organizers);
  const seen = new Set(privacy.seenGivers);
  const views = [...new Set([...people.map(({id}) => owner(id)), ...organizers])].map((viewer) => {
    const owned = people.map(({id}) => id).filter((id) => owner(id) === viewer);
    const ownedSet = new Set(owned);
    return {
      owned, ownedSet, organizer: organizers.has(viewer),
      asked: privacy.questionGivers.filter((asker) => !ownedSet.has(asker) && ownedSet.has(previous.get(asker) ?? "")),
    };
  });
  const oneLoop = (changes: JoinCandidate) => {
    const visited = new Set<string>();
    let cursor: string | undefined = people[0].id;
    while (cursor !== undefined && !visited.has(cursor)) {
      visited.add(cursor);
      cursor = changes.get(cursor) ?? previous.get(cursor);
    }
    return visited.size === people.length;
  };
  const observations = candidates.map((changes) => {
    const organizer = organizers.size
      ? `${[...seen].filter((id) => !changes.has(id)).length}|${oneLoop(changes)}`
      : "";
    return views.map((view) => [
      view.owned.map((id) => changes.get(id) ?? previous.get(id)).join(","),
      view.asked.map((id) => Number(changes.has(id))).join(""),
      view.organizer ? organizer : "",
    ].join("/"));
  });

  let remaining = candidates.map((_, index) => index);
  while (remaining.length) {
    checkTime?.();
    const safeViews = views.map((view, v) => {
      const groups = new Map<string, {size: number; values: Map<string, Set<string>>; counts: Map<string, number>}>();
      for (const index of remaining) {
        const key = observations[index][v];
        let group = groups.get(key);
        if (!group) groups.set(key, group = {size: 0, values: new Map(), counts: new Map()});
        group.size++;
        for (const [giver, recipient] of candidates[index]) {
          if (view.ownedSet.has(giver)) continue;
          group.values.set(giver, (group.values.get(giver) ?? new Set<string>()).add(recipient));
          group.counts.set(giver, (group.counts.get(giver) ?? 0) + 1);
        }
      }
      // a giver who keeps their person in some look-alike candidate could still have that person
      return new Set([...groups].filter(([, {size, values, counts}]) => [...values].every(([giver, recipients]) =>
        recipients.size + Number(counts.get(giver)! < size) > 1)).map(([key]) => key));
    });
    const safe = remaining.filter((index) => safeViews.every((keys, v) => keys.has(observations[index][v])));
    if (safe.length === remaining.length) return safe.map((index) => candidates[index]);
    remaining = safe;
  }
  return null;
}

/**
 * Finds late-join changes that keep other people's new matches ambiguous (see choosePrivateJoin).
 *
 * Changing one giver (A→B becomes A→joiner→B) tells A that the joiner has B. Changing two (A→B and D→C become
 * A→joiner, joiner→C, D→B) still tells D that the joiner took C. So at least three givers must change. The search
 * tries smaller changes first, up to joinMaximumChanged, with the preference in JoinPrivacy.keep. Candidate pools
 * are bounded (see joinCandidates), so null means no private option was found, not that none is possible.
 */
export function privateJoins(
  rules: DrawRules, previous: Pairs, joining: string, privacy: JoinPrivacy, checkTime?: () => void,
): Pairs[] | null {
  if (rules.people.length < minimumPeople || !rules.indices.has(joining) || previous.has(joining)) return null;
  const keep = new Set(privacy.keep);
  const passes = keep.size ? [keep, new Set<string>()] : [keep];
  for (const frozen of passes) {
    const eligible = rules.people.map(({id}) => id).filter((id) => previous.has(id) && !frozen.has(id));
    for (let size = 3; size <= Math.min(eligible.length, joinMaximumChanged); size++) {
      const safe = choosePrivateJoin(rules, previous, privacy,
        joinCandidates(rules, previous, joining, eligible, size, checkTime), checkTime);
      if (safe?.length) return safe.map((changes) => new Map([...previous, ...changes]));
    }
  }
  return null;
}

/** Picks a random result from privateJoins; inherits its bounded-search limits and null result. */
export function addToDraw(
  rules: DrawRules, previous: Pairs, joining: string, privacy: JoinPrivacy, checkTime?: () => void,
): Pairs | null {
  return shuffled(privateJoins(rules, previous, joining, privacy, checkTime) ?? [])[0] ?? null;
}

export function repairReportedPair(rules: DrawRules, pairs: Pairs, requester: string, checkTime?: () => void): Pairs | null {
  return pairs.has(requester) ? repairDraw(rules, pairs, [requester], checkTime) : null;
}
