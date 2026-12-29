// A uniqueness conflict must not retry a stale stock projection. Only replay
// an authenticated, hash-matched submission, including after a lost response.
export async function appendOnce<T>(
  replay: () => Promise<T | null>,
  prepare: () => Promise<{ insert: () => Promise<T>; checkConflict: () => Promise<void> }>,
) {
  const prior = await replay()
  if (prior !== null) return prior
  const { insert, checkConflict } = await prepare()
  try {
    return await insert()
  } catch (error) {
    const committed = await replay()
    if (committed !== null) return committed
    await checkConflict()
    throw error
  }
}
