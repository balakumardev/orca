// Tracks the background shells an OpenCode 2 TUI reports, so a finished turn can stay live while they run.
export function getTuiShellTrackerSource(): string[] {
  return String.raw`
const TUI_SHELLS_MAX = 64;
const TUI_MONITORING_REFRESH_TICKS = 3000;

// A live shell is one created and not yet exited or deleted, as OpenCode's own footer counts them; its owner is info.metadata.sessionID.
function createTuiShellTracker(rootOf) {
  const shells = new Map();
  // A shell started by a subagent still belongs to its root's pane.
  const commands = (root) => [...shells.values()].filter((shell) => rootOf(shell.sessionID) === root).map((shell) => shell.command);
  return {
    // Shell events carry no session of their own, so the caller must stop at true.
    observe(event) {
      const properties = event.data || {};
      if (event.type === "shell.created") {
        const info = properties.info;
        const owner = info?.metadata?.sessionID;
        if (typeof info?.id !== "string" || typeof owner !== "string") return true;
        shells.delete(info.id);
        shells.set(info.id, { sessionID: owner, command: String(info.command || "shell") });
        if (shells.size > TUI_SHELLS_MAX) shells.delete(shells.keys().next().value);
        return true;
      }
      if (event.type === "shell.exited" || event.type === "shell.deleted") {
        shells.delete(properties.id);
        return true;
      }
      return false;
    },
    commands,
    // Shells of any owned root keep the pane live, but the row names the root the pane last ran, so an older session never takes the pane back.
    held(roots, lastRoot) {
      const all = roots.flatMap(commands);
      const root = roots.includes(lastRoot) ? lastRoot : roots.find((id) => commands(id).length > 0);
      return all.length === 0 ? undefined : { root, commands: all };
    },
    // An exit missed while disconnected would pin Monitoring forever, so a reconnect forgets every shell.
    clear: () => shells.clear(),
  };
}

// Orca decays a working row after 30 silent minutes, so a long hold restates itself every 5.
function shouldRestateHold(ticks, lastLevel, factoryID) {
  return ticks % TUI_MONITORING_REFRESH_TICKS === 0 && lastLevel?.kind === "monitoring" && desiredFactoryID === factoryID;
}`.split('\n')
}
