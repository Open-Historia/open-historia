import React, { createContext, useContext, useEffect, useState } from "react";

// A surface that is conditionally rendered vanishes the instant its flag turns
// false, which is the one thing CSS alone cannot animate. Presence keeps the
// children mounted for one short exit animation after `open` turns false, and
// marks that phase on a boxless wrapper so styles.css can play the exit on the
// surface itself:
//
//   [data-oh-presence="leaving"] > * { animation: oh-surface-out ... }
//
// Two ways to give it children:
//   <Presence open={flag}>{...jsx...}</Presence>
//     (leaveMs lengthens the exit for a surface with a longer animation)
//     for a surface whose content does not depend on a value that is null
//     while it is closed (the JSX is built by the parent on every render);
//   <Presence open={Boolean(item)} value={item}>{(item) => ...jsx...}</Presence>
//     for one that does: the function runs only while mounted, and during
//     the exit it is handed the last value the surface was open with.
//
// Portalled surfaces are not DOM children of the wrapper; they read
// usePresenceLeaving() and apply the exit class themselves.
//
// Entrances need no help: every positioned surface fades in through the
// attribute rules in styles.css, and the bigger ones add .oh-surface-in.
export const PRESENCE_LEAVE_MS = 150;

const PresenceContext = createContext(false);

export const usePresenceLeaving = () => useContext(PresenceContext);

export const Presence = ({ open, value, leaveMs = PRESENCE_LEAVE_MS, children }) => {
  const [prevOpen, setPrevOpen] = useState(open);
  const [leaving, setLeaving] = useState(false);
  const [lastValue, setLastValue] = useState(value);
  // Derived from props using React's state-adjustment pattern (no render-time
  // ref mutations, safe under concurrent rendering and React Compiler).
  if (prevOpen !== open) {
    setPrevOpen(open);
    setLeaving(!open);
  }
  if (open && lastValue !== value) {
    setLastValue(value);
  }

  useEffect(() => {
    if (!leaving || open) return undefined;
    const timer = setTimeout(() => setLeaving(false), leaveMs);
    return () => clearTimeout(timer);
  }, [leaving, leaveMs, open]);

  if (!open && !leaving) return null;
  const phase = open ? "in" : "leaving";
  const content = typeof children === "function" ? children(open ? value : lastValue) : children;
  return (
    <PresenceContext.Provider value={!open}>
      <div data-oh-presence={phase} style={{ display: "contents" }}>{content}</div>
    </PresenceContext.Provider>
  );
};

export default Presence;
