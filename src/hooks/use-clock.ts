import { useEffect, useState } from "react";
import { clockTime, fullDate, greeting, timelineNow } from "../lib/formatters";
export function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const interval = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(interval);
  }, []);
  return {
    time: clockTime(now),
    date: fullDate(now),
    greeting: greeting(now),
    position: timelineNow(now),
  };
}
