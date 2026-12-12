const ARROWS = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };
const LETTER_ARROWS = { KeyH: "left", KeyL: "right", KeyK: "up", KeyJ: "down" };

const dirValue = (dir) => (dir === "left" || dir === "up" ? -1 : 1);

function directionOf(event) {
  if (ARROWS[event.key]) return { dir: ARROWS[event.key], letter: false };
  if (LETTER_ARROWS[event.code]) return { dir: LETTER_ARROWS[event.code], letter: true };
  return null;
}

export function keyAction(event, ctx = {}) {
  if (event.metaKey || event.ctrlKey || event.isComposing) return null;
  const { shiftKey: shift, altKey: alt } = event;
  const mode = ctx.mode === "header" ? "header" : "card";

  if (event.key === "Escape") return { type: "clear" };
  if (event.key === "Enter" && !shift && !alt) return { type: mode === "header" ? "edit-title" : "edit" };

  if (event.code === "KeyC" && !shift && !alt) return { type: "add-column" };
  if ((event.code === "Slash" || event.key === "/") && !shift && !alt) return { type: "filter" };

  const direction = directionOf(event);

  if (mode === "header") {
    if (!direction) return null;
    const { dir, letter } = direction;
    if (!letter && alt && shift && (dir === "left" || dir === "right")) {
      return { type: "move-column", delta: dirValue(dir) };
    }
    if (alt || shift) return null;
    if (dir === "down") return { type: "select-first-card" };
    if (dir === "left" || dir === "right") return { type: "select-adjacent", delta: dirValue(dir) };
    return null;
  }

  if (event.code === "Space" && !shift && !alt) return { type: "toggle-children" };
  if (event.code === "KeyN" && !alt) return { type: "add-card", where: shift ? "top" : "below" };

  if (!direction) return null;
  const { dir, letter } = direction;
  if (letter) {
    if (shift || alt) return null;
    return dir === "up" || dir === "down"
      ? { type: "select-card", delta: dirValue(dir) }
      : { type: "select-adjacent", delta: dirValue(dir) };
  }
  if (!shift && !alt) {
    return dir === "up" || dir === "down"
      ? { type: "select-card", delta: dirValue(dir) }
      : { type: "select-adjacent", delta: dirValue(dir) };
  }
  if (shift && !alt) {
    return dir === "up" || dir === "down"
      ? { type: "move-card", delta: dirValue(dir) }
      : { type: "move-card-column", delta: dirValue(dir) };
  }
  if (shift && alt && (dir === "up" || dir === "down")) {
    return { type: "move-card-edge", edge: dir === "up" ? "top" : "bottom" };
  }
  return null;
}
