import { describe, expect, it } from "vitest";
import { homeRecordedGame, labRecordedGame, recordedGames } from "./recordedGames";

describe("recordedGames", () => {
  it("ships between 10 and 20 real BC trajectories", () => {
    expect(recordedGames.length).toBeGreaterThanOrEqual(10);
    expect(recordedGames.length).toBeLessThanOrEqual(20);
    for (const game of recordedGames) {
      expect(game.solver).toBe("bc");
      expect(game.config.name).toBe("en_5_normal");
      expect(game.steps).toHaveLength(game.attempts);
      expect(game.steps.at(-1)?.guess).toBe(game.answer);
    }
  });

  it("selects completed replays for the home and lab grids", () => {
    expect(homeRecordedGame.attempts).toBeGreaterThanOrEqual(3);
    expect(labRecordedGame.attempts).toBeGreaterThanOrEqual(4);
    expect(homeRecordedGame.answer).not.toBe("");
    expect(labRecordedGame.answer).not.toBe("");
  });
});
