import { Server, routePartykitRequest } from "partyserver";
import type { Connection, ConnectionContext, WSMessage } from "partyserver";
import GameRoom from "./index";
import { roomFromServer } from "./adapter";

export class Main extends Server<Env> {
  static options = { hibernate: true };

  private gameRoom?: GameRoom;

  private get game(): GameRoom {
    const server = this;
    return (this.gameRoom ??= new GameRoom(
      roomFromServer({
        get name() {
          return server.name;
        },
        ctx: this.ctx,
        getConnections: () => this.getConnections(),
      }),
    ));
  }

  onStart() {
    return this.game.onStart();
  }

  onConnect(connection: Connection, ctx: ConnectionContext) {
    return this.game.onConnect(connection, ctx);
  }

  onMessage(connection: Connection, message: WSMessage) {
    return this.game.onMessage(message as string, connection);
  }

  onClose(connection: Connection) {
    return this.game.onClose(connection);
  }

  onRequest(request: Request) {
    return this.game.onRequest(request);
  }

  onAlarm() {
    return this.game.onAlarm();
  }
}

export type Env = { Main: DurableObjectNamespace<Main> };

export default {
  async fetch(request, env) {
    return (
      (await routePartykitRequest(request, env)) ??
      new Response("Not Found", { status: 404 })
    );
  },
} satisfies ExportedHandler<Env>;
