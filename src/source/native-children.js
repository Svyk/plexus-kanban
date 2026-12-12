import { BOARD_PATTERN, boardFromPull } from "../model/board.js";
import { planAddCard, planAddColumn, planAddColumns, planMoveCard, planMoveColumn } from "../model/plan.js";

export default {
  kind: "native-children",
  pattern: BOARD_PATTERN,
  read(boardUid, api = globalThis.roamAlphaAPI, options) {
    return boardFromPull(api.data.pull(BOARD_PATTERN, [":block/uid", boardUid]), options);
  },
  planMove: planMoveCard,
  planMoveColumn,
  planAdd: planAddCard,
  planAddColumn,
  planAddColumns,
  async execute(write, api = globalThis.roamAlphaAPI) {
    const location = { "parent-uid": write.parent, order: write.order };
    if (write.op === "move") {
      await api.data.block.move({ location, block: { uid: write.uid } });
    } else if (write.op === "create") {
      await api.data.block.create({ location, block: { uid: write.uid, string: write.string ?? "" } });
    } else if (write.op === "markdown") {
      await api.data.block.fromMarkdown({ location, "markdown-string": write.markdown });
    } else {
      throw new Error(`Unknown write op: ${write.op}`);
    }
  },
};
