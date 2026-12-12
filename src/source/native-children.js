import { BOARD_PATTERN, boardFromPull } from "../model/board.js";
import { planAddCard, planAddColumn, planMoveCard, planMoveColumn } from "../model/plan.js";

export default {
  kind: "native-children",
  pattern: BOARD_PATTERN,
  read(boardUid, api = globalThis.roamAlphaAPI) {
    return boardFromPull(api.data.pull(BOARD_PATTERN, [":block/uid", boardUid]));
  },
  planMove: planMoveCard,
  planMoveColumn,
  planAdd: planAddCard,
  planAddColumn,
  async execute(write, api = globalThis.roamAlphaAPI) {
    const location = { "parent-uid": write.parent, order: write.order };
    if (write.op === "move") {
      await api.data.block.move({ location, block: { uid: write.uid } });
    } else if (write.op === "create") {
      await api.data.block.create({ location, block: { uid: write.uid, string: write.string ?? "" } });
    } else {
      throw new Error(`Unknown write op: ${write.op}`);
    }
  },
};
