export async function withBoardLock(name, fn, nav = globalThis.navigator) {
  const locks = nav?.locks;
  if (!locks || typeof locks.request !== "function") {
    return { acquired: true, fallback: true, value: await fn() };
  }
  return locks.request(name, { ifAvailable: true }, async (lock) => {
    if (!lock) return { acquired: false };
    return { acquired: true, value: await fn() };
  });
}
