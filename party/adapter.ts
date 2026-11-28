import type { Connection, Room, Storage } from "./types";

export function roomFromServer(server: {
  readonly name: string;
  ctx: { storage: Storage };
  getConnections(): Iterable<Connection>;
}): Room {
  return {
    get id() {
      return server.name;
    },
    storage: server.ctx.storage,
    getConnections: () => server.getConnections(),
  };
}
