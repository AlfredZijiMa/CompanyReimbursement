import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Modal } from "./modal";

type Ask = (message: string) => Promise<boolean>;
const ConfirmationContext = createContext<Ask | null>(null);
export function useConfirmation() {
  const ask = useContext(ConfirmationContext);
  if (!ask) throw new Error("ConfirmationProvider is required.");
  return ask;
}
export function ConfirmationProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const resolver = useRef<((answer: boolean) => void) | null>(null);
  const ask = useCallback<Ask>((text) => {
    // A second request must never replace an unanswered confirmation.
    if (resolver.current) return Promise.resolve(false);
    return new Promise((resolve) => {
      resolver.current = resolve;
      setMessage(text);
    });
  }, []);
  const finish = (answer: boolean) => {
    const resolve = resolver.current;
    resolver.current = null;
    setMessage(null);
    resolve?.(answer);
  };
  useEffect(
    () => () => {
      resolver.current?.(false);
      resolver.current = null;
    },
    [],
  );
  const zh = document.documentElement.lang.startsWith("zh");
  return (
    <ConfirmationContext.Provider value={ask}>
      {children}
      {message !== null &&
        createPortal(
          <Modal
            label={zh ? "確認操作" : "Confirm action"}
            cancel={() => finish(false)}
          >
            <h2>{zh ? "確認操作" : "Confirm action"}</h2>
            <p>{message}</p>
            <div className="toolbar">
              <button data-modal-autofocus onClick={() => finish(false)}>
                {zh ? "取消" : "Cancel"}
              </button>
              <button className="primary" onClick={() => finish(true)}>
                {zh ? "確認" : "Confirm"}
              </button>
            </div>
          </Modal>,
          document.body,
        )}
    </ConfirmationContext.Provider>
  );
}
