import { useLayoutEffect, useRef } from "react";

// A map or subscription can keep the same listener for its whole lifetime.
// Publish changes before paint, never from a render React might abandon.
export function useCommittedRef(value) {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  }, [value]);
  return ref;
}
