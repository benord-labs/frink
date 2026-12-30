// How Frink wants every agent to work, said once and in the same words to all of them. The wording is
// tested and not ours, so change it only with a comparison at hand.

/** For any agent, on any provider. From the base instructions of OpenAI's Codex (Apache-2.0). */
export const USE_YOUR_TOOLS =
  'Discover and use relevant tools proactively when they may help carry out the requested task, before asking the user for information they may already contain. If an attempt fails, diagnose the failure, try a permitted recovery, and finish independent work. End your turn due to a blocker only if no authorized step can advance the task. In that case, clearly state the specific blocker and what work remains.';
