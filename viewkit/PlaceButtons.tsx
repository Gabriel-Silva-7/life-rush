import { useRef } from "react";
import type { StageProps } from "./index";
import { buildings, project } from "./scene";
import type { Frame } from "./scene";

/**
 * Camada HTML sobre o palco: um botão por prédio, cobrindo o prédio inteiro. É o mesmo
 * componente nas duas vistas, então clique, toque e teclado se comportam igual em A e C.
 */
export function PlaceButtons({
  frame,
  destinations,
  events,
  dispatch,
}: Pick<StageProps, "destinations" | "events" | "dispatch"> & { frame: Frame }) {
  const stamp = useRef({ events, n: 0 });
  if (stamp.current.events !== events) stamp.current = { events, n: stamp.current.n + 1 };
  const rejected = events.find((event) => event.type === "WalkRejected");

  return (
    <div className="place-layer">
      {buildings.map((building) => {
        const destination = destinations.find(({ place }) => place.id === building.placeId);
        if (!destination) return null;
        const topLeft = frame.toPx({ x: building.extent.u0, y: building.extent.v0 });
        const bottomRight = frame.toPx({ x: building.extent.u1, y: building.extent.v1 });
        const status = destination.isCurrent ? "aqui" : `${destination.hours} h`;
        // Rótulo fora das portas e sem cobrir prédio vizinho: sobre o telhado, ou abaixo da entrada.
        const doorPx = frame.toPx(project(building.door.x, building.door.y + 0.9));
        const chipStyle =
          building.labelAnchor === "door"
            ? { left: doorPx.x - topLeft.x, top: doorPx.y - topLeft.y, bottom: "auto" }
            : { bottom: "100%", top: "auto", marginBottom: 2 };
        const shake = rejected?.type === "WalkRejected" && rejected.to === building.placeId;
        return (
          <button
            key={`${building.placeId}${shake ? `:${stamp.current.n}` : ""}`}
            type="button"
            className={`place-hit${destination.isCurrent ? " is-current" : ""}${shake ? " is-rejected" : ""}`}
            data-place={building.placeId}
            aria-label={`${building.label}, ${destination.isCurrent ? "local atual" : `caminhar, ${destination.hours} h`}`}
            style={{
              left: topLeft.x,
              top: topLeft.y,
              width: bottomRight.x - topLeft.x,
              height: bottomRight.y - topLeft.y,
            }}
            onClick={() => dispatch({ type: "Walk", to: building.placeId })}
          >
            <span className="place-chip" aria-hidden="true" style={chipStyle}>
              <strong>{building.label}</strong>
              <small>{status}</small>
            </span>
          </button>
        );
      })}
    </div>
  );
}
