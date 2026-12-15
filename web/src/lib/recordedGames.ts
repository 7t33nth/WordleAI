import raw from "../data/recorded-games.json";
import type { AISolve } from "../types";

export const recordedGames = raw as unknown as AISolve[];

export const homeRecordedGame: AISolve =
  recordedGames.find((game) => game.attempts >= 3) ?? recordedGames[0];

export const labRecordedGame: AISolve =
  recordedGames.find((game) => game.attempts >= 4) ?? recordedGames[0];
