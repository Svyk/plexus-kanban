import { BOARD_PATTERN, boardFromPull } from "../model/board.js";

// planMove, planAdd, planAddColumn, planRenameColumn and planMoveColumn land in M2.
export default {
  kind: "native-children",
  pattern: BOARD_PATTERN,
  read(boardUid, api = globalThis.roamAlphaAPI) {
    return boardFromPull(api.data.pull(BOARD_PATTERN, [":block/uid", boardUid]));
  },
};
