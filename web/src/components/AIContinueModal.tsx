import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { useApp } from "../context/AppContext";
import type { GameState } from "../types";

export function AIContinueModal({
  state,
  onClose,
  onCompleted,
  onStopped,
}: {
  state: GameState | null;
  onClose: () => void;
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
      
      // Mark game as assisted since we're using AI
      const updatedState = { ...currentGameState, assisted: true };
      
      try {
        // First, get a hint for the current move
        let hint = null;
        try {
          const response = await api.hint(currentGameState.session_id, currentGameState.session_token ?? "");
          hint = response.hint;
          currentGameState = response.state;
        } catch (err) {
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
            // If no hint available, we can't proceed
            setMessage(t("error.noHintAvailable"));
            break;
          }
          
          try {
            // Submit the guess
            const response = await api.submitGuess(
              currentGameState.session_id,
              guessWord,
              currentGameState.session_token ?? ""
            );
            
            currentGameState = response;
            
            // Record activity for this move (but not for every auto-move as per requirements)
            if (currentGameState.status !== "in_progress") {
              // Only record at the end of the game
              await recordActivity();
            }
            
            // Add delay between moves to make it visible
            await new Promise(resolve => setTimeout(resolve, 1000));
            
            // Get a new hint for next move (if game is still in progress)
            if (currentGameState.status === "in_progress" && !stopRequested.current) {
              try {
                const hintResponse = await api.hint(currentGameState.session_id, currentGameState.session_token ?? "");
                hint = hintResponse.hint;
                currentGameState = hintResponse.state;
              } catch (err) {
                console.warn("Could not get hint for next move:", err);
                // Continue with the game even if we can't get a new hint
              }
            }
          } catch (error) {
            if (error instanceof ApiError && error.code === "stale_state") {
              // Handle stale state by getting fresh game state
              try {
                const freshState = await api.getSession(currentGameState.session_id, currentGameState.session_token ?? "");
                currentGameState = freshState;
                // Continue with the same word or get a new hint
              } catch (refreshError) {
                console.warn("Could not refresh game state:", refreshError);
                break; // Stop if we can't refresh
              }
            } else {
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
    <Modal 
      title={t("game.aiContinueTitle")} 
      onClose={onClose} 
      closeLabel={t("common.close")}
    >
      <p>{t("game.aiContinueIntro")}</p>
      <p>{t("game.aiContinueNote")}</p>
      
      {message ? (
        <p className="form-error" role="alert">
          {message}
        </p>
      ) : null}
      
      <div className="modal-actions">
        <button
          type="button"
          className="button button-secondary"
          onClick={onClose}
        >
          {t("common.cancel")}
        </button>
        {isPlaying ? (
          <button
            type="button"
            className="button button-secondary"
            onClick={stopPlaying}
            disabled={isStopping}
          >
            {isStopping ? t("common.stopping") : t("game.stop")}
          </button>
        ) : (
          <button
            type="button"
            className="button button-primary"
            onClick={playAsAI}
          >
            {t("game.start")}
          </button>
        )}
      </div>
    </Modal>
  );
}