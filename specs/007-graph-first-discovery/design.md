# 007: Graph-first discovery (design, DRAFT for Eric's review)

Agreed with Eric 2026-12-16, by chat. Nothing is built from this until he has read and corrected it.

## Why
The current tool asks every question first and draws the architecture only at the very end. Its stack review then loops "until nothing new", and a model always finds something new, so it never ends (2026-12-16 cluster run: 15m44s, rounds 3 and 4 each raised ~24 new questions).

## The idea in one line
The AI draws the architecture from the first message. Then it and the person work it out together, one question at a time, and the graph changes as they go. The person decides when it is done.

## The loop
1. **Start.** The person types the idea (plus any context: a repo, docs, links).
2. **First draft, straight away.** The AI draws the literal pieces it assumes: framework (e.g. Next.js), hosting platform, domain, storage, CRM, payments, messaging, whatever the idea implies.
3. **Every turn makes three things, under one version number:**
   - a short written "here is what I think you are building"
   - the graph
   - what changed since last turn, and why ("added Stripe, swapped Postgres for Supabase, kept Vercel, because you said X")
4. **Next question.** The AI asks the one question whose answer would change the graph the most ("Do customers pay online?" before "What colour is the button?"). Same format as today: 3 options, one recommended.
5. **The answer updates the graph**, and the turn is recorded. Back to 3.
6. **The person can also point at any piece**: "why this?" or "swap it".
7. **Done is the person's call.**

## Assumed vs confirmed
- Every piece the AI assumed is shown dashed, with a one-line "why I picked this" and one alternative.
- It turns solid when the person confirms it.
- Guards against anchoring (keeping a piece only because it was drawn first).

## Checks (security, cost, lock-in, outage, think-bigger)
- Offered when they become relevant ("payments just appeared: want a quick security look?"). The person can say yes or skip.
- At done, the tool offers deeper passes on any topic, on request. No automatic looping.

## After done
The final graph becomes the build plan and tasks (cost totals and requirement coverage as today).

## Keep from today's tool
The 3-options question format, evidence citations for agent answers, the cost math, the requirement-to-task coverage check, the budget caps. The order is rebuilt around the graph.

## Open questions
- (none recorded yet)
