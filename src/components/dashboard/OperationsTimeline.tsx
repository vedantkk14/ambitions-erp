import { useState } from "react";
import { Tip } from "../ui/tooltip";
import type { OperationEvent } from "../../types";
import { useClock } from "../../hooks/use-clock";
export function OperationsTimeline({ events }: { events: OperationEvent[] }) {
  const { time, position } = useClock();
  const [selected, setSelected] = useState<OperationEvent | null>(null);
  return (
    <div>
      <div className="timeline-scroll">
        <div className="timeline">
          <div className="timeline-track" />
          <div
            className="timeline-progress"
            style={{ width: `${position}%` }}
          />
          {events.map((event) => (
            <Tip
              key={event.id}
              label={
                <>
                  <b>
                    {event.time} · {event.title}
                  </b>
                  <span className="block mt-1">{event.detail}</span>
                </>
              }
            >
              <button
                className={`timeline-event event-${event.color}`}
                style={{ left: `${event.position}%` }}
                aria-label={`${event.time}: ${event.title}, ${event.detail}`}
                onClick={() =>
                  setSelected(selected?.id === event.id ? null : event)
                }
              >
                <span />
              </button>
            </Tip>
          ))}
          <div className="timeline-now" style={{ left: `${position}%` }}>
            <span>{time}</span>
            <i />
          </div>
          <div className="timeline-hours">
            {["7a", "9a", "11a", "1p", "3p", "5p"].map((hour) => (
              <span key={hour}>{hour}</span>
            ))}
          </div>
        </div>
      </div>
      {selected && (
        <p className="mt-2 text-xs text-muted-foreground" role="status">
          <strong className="text-foreground">
            {selected.time} · {selected.title}
          </strong>{" "}
          — {selected.detail}
        </p>
      )}
    </div>
  );
}
