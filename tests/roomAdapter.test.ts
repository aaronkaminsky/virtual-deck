import { describe, it, expect } from "vitest";
import { roomFromServer } from "../party/adapter";

describe("roomFromServer", () => {
  it("reads id lazily from server.name", () => {
    let ready = false;
    const server = {
      get name(): string {
        if (!ready) throw new Error("name not available");
        return "room-x";
      },
      ctx: { storage: {} as any },
      getConnections: () => [] as any[],
    };
    const room = roomFromServer(server);
    ready = true;
    expect(room.id).toBe("room-x");
  });

  it("delegates storage and getConnections", () => {
    const storage = {} as any;
    const conns = [{ id: "a" }, { id: "b" }] as any[];
    const server = {
      name: "r",
      ctx: { storage },
      getConnections: () => conns,
    };
    const room = roomFromServer(server);
    expect(room.storage).toBe(storage);
    expect([...room.getConnections()]).toEqual(conns);
  });
});
