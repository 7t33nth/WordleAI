import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { useApp } from "../context/AppContext";
import type { GameState } from "../types";

export function AIContinueButton({
  state,
  onCompleted,
  onStopped,
}: {
  state: GameState | null;
  onCompleted: () => void;
  onStopped: () => void;
}) {
  const { t, toast, recordActivity } = useApp();
  const [isPlaying, setIsPlaying] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  const stopRequested = useRef(false);
  const [message, setMessage] = useState<string | null>(null);

  const playAsAI = useCallback(async () => {
    if (!state || state.status !== "in_progress") return;
    
    setIsPlaying(true);
    stopRequested.current = false;
    setMessage(null);
    
    try {
      // Start the auto-play process
      let currentGameState = state;
      
      // First, check if we have a hint for the current move
      let hint = null;
      try {
        const response = await api.hint(state.session_id, state.session_token ?? "");
        hint = response.hint;
        currentGameState = response.state;
      } catch (err) {
        // If we can't get a hint, continue with manual play or just go for the next guess
        console.warn("Could not get hint:", err);
      }
      
      // Play until game is over or stop is requested
      while (
        currentGameState.status === "in_progress" && 
        !stopRequested.current &&
        currentGameState.remaining_attempts > 0
      ) {
        let guessWord = "";
        
        if (hint && hint.word) {
          // Use the hint word
          guessWord = hint.word;
        } else {
          // If no hint available, we need to make a guess somehow
          // This could be handled by the AI solver or we can use a fallback
          console.warn("No hint available for current move");
          break; // We'll stop if no valid word is available
        }
        
        try {
          // Submit the guess
          const response = await api.submitGuess(
            currentGameState.session_id,
            guessWord,
            state.session_token ?? ""
          );
          
          currentGameState = response;
          
          // Update the UI with the new state
          // Note: This assumes we have a way to update the parent component's state
          
          // Record activity for this move
          await recordActivity();
          
          // Add delay between moves to make it visible
          await new Promise(resolve => setTimeout(resolve, 1000));
          
          // Get a new hint for next move (if game is still in progress)
          if (currentGameState.status === "in_progress" && !stopRequested.current) {
            try {
              const hintResponse = await api.hint(currentGameState.session_id, state.session_token ?? "");
              hint = hintResponse.hint;
              currentGameState = hintResponse.state;
            } catch (err) {
              console.warn("Could not get hint for next move:", err);
              // Continue with the game even if we can't get a new hint
            }
          }
        } catch (error) {
          if (error instanceof Error && error.message.includes("stale_state")) {
            // Handle stale state by getting fresh game state
            try {
              const freshState = await api.getSession(state.session_id, state.session_token ?? "");
              currentGameState = freshState;
              // Continue with the same word or get a new hint
            } catch (refreshError) {
              console.warn("Could not refresh game state:", refreshError);
              break; // Stop if we can't refresh
            }
          } else {
            // For other errors, stop the auto-play
            throw error;
          }
        }
      }
      
      // Game is complete or stopped
      setIsPlaying(false);
      if (stopRequested.current) {
        onStopped();
      } else {
        onCompleted();
      }
    } catch (error) {
      console.error("Error during AI continue:", error);
      setMessage(t("error.generic"));
      setIsPlaying(false);
      onStopped();
    }
  }, [state, t, recordActivity, onCompleted, onStopped]);

  const stopPlaying = useCallback(() => {
    if (!isPlaying) return;
    
    setIsStopping(true);
    stopRequested.current = true;
    
    // Give a short delay to process the stop request
    setTimeout(() => {
      setIsStopping(false);
      onStopped();
    }, 500);
  }, [isPlaying, onStopped]);

  // Clean up when component unmounts or game state changes
  useEffect(() => {
    return () => {
      if (isPlaying) {
        stopRequested.current = true;
      }
    };
  }, [isPlaying]);

  if (!state || state.status !== "in_progress") {
    return null;
  }

  return (
    <div className="ai-continue-button-container">
      {isPlaying ? (
        <button
          type="button"
          className="button button-secondary button-small"
          onClick={stopPlaying}
          disabled={isStopping}
        >
          {isStopping ? t("common.stopping") : t("game.stop")}
        </button>
      ) : (
        <button
          type="button"
          className="button button-primary button-small"
          onClick={playAsAI}
        >
          {t("game.continueAsAI")}
        </button>
      )}
      
      {message ? (
        <p className="form-error" role="alert">
          {message}
        </p>
      ) : null}
    </div>
  );
}