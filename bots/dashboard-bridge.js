// The app's side of the Fridge in every chat: installs the server half (dashboard-server.js) and does what it is asked.
const Server = require("./dashboard-server");

// The text arrives by stdin; an empty one takes the file away.
const WINDOWS = "$ErrorActionPreference = 'Stop'; $utf8 = New-Object Text.UTF8Encoding($false); "
  + "$text = (New-Object IO.StreamReader([Console]::OpenStandardInput(), $utf8)).ReadToEnd(); "
  + "$dir = Join-Path $env:USERPROFILE '.config\\opencode\\plugins'; $file = Join-Path $dir $env:FRIDGE_FILE; "
  + "if ($text -eq '') { if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file -Force } } else { "
  + "New-Item -ItemType Directory -Force -Path $dir | Out-Null; if ((Test-Path -LiteralPath $file) -and [IO.File]::ReadAllText($file) -ceq $text) { exit 0 }; $tmp = $file + '.tmp-' + $PID; "
  + "try { [IO.File]::WriteAllText($tmp, $text, $utf8); Move-Item -LiteralPath $tmp -Destination $file -Force } "
  + "finally { if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force } } }";
const POSIX = "set -eu; umask 077; dir=\"${XDG_CONFIG_HOME:-$HOME/.config}/opencode/plugins\"; file=\"$dir/$FRIDGE_FILE\"; "
  + "if [ \"$FRIDGE_KEEP\" = 0 ]; then rm -f \"$file\"; else mkdir -p \"$dir\"; tmp=\"$file.tmp-$$\"; "
  + "cat > \"$tmp\"; if cmp -s \"$tmp\" \"$file\"; then rm -f \"$tmp\"; else mv -f \"$tmp\" \"$file\" || { rm -f \"$tmp\"; exit 1; }; fi; fi";

/** The program that writes the file, or with no text takes it away. */
function writer(platform, file, text) {
  const env = { FRIDGE_FILE: file, FRIDGE_KEEP: text === "" ? "0" : "1" };
  return platform === "windows"
    ? { program: "powershell", args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", WINDOWS], env, stdin: text, timeout: 30 }
    : { program: "sh", args: ["-c", POSIX], env, stdin: text, timeout: 30 };
}

/**
 * @param {{ ctx: any, server: any, id: string, name: string, tools: any[], on: () => boolean, local: () => boolean | Promise<boolean>,
 *   knows: (agent: string | undefined) => boolean, log: (text: string) => void, disposed: () => boolean }} host
 *   `on`: whether the tools are to be there. `local`: the server is on this computer, where the file can be written.
 *   `knows`: the caller is surely this window's, so another one that hears the same call lets it go first.
 */
function createBridge(host) {
  const { ctx, server } = host;
  const tools = new Map(host.tools.map((tool) => [tool.name, tool]));
  const ask = async (method, input, directory) => {
    const response = await server.RpcAsync(host.id, method, input, directory === undefined ? undefined : { directory });
    return response?.ok === true ? response.json?.output ?? response.json ?? {} : null;
  };
  const platform = () => ctx.GetService("App").Platform;

  async function serve(event) {
    // The folder whose half is asking; the app does not say it in the event of an RPC.
    const { id, agent, directory } = event.data ?? {};
    if (typeof id !== "string" || host.disposed() || !host.on()) {
      return;
    }
    if (!host.knows(agent)) {
      await task.wait(0.4);
    }
    const call = (await ask("take", { id }, directory))?.call;
    if (call == null) {
      return; // another window has it
    }
    let answer;
    try {
      const tool = tools.get(call.tool);
      if (tool === undefined) {
        throw new Error("No tool " + String(call.tool) + " in this version of the plugin.");
      }
      answer = { id, text: String(await tool.call(call.args, { sessionId: call.sessionID, directory: call.directory })) };
    } catch (error) {
      answer = { id, error: String(error?.message ?? error) };
    }
    for (let i = 0; i < 3 && (await ask("done", answer, directory)) === null; i += 1) {
      await task.wait(0.5);
    }
  }

  let busy = false;
  let again = false;
  /** Brings the file up to this version, or takes it away when the tools are not wanted. Writes only when it has to. */
  async function keep() {
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    try {
      do {
        again = false;
        if (host.disposed() || !(await host.local())) {
          break;
        }
        const wanted = host.on() ? Server.make({ id: host.id, name: host.name, tools: host.tools }) : null;
        // Right after a start the server may still be loading its plugins: absent is not yet missing.
        let now = (await ask("hello", {}))?.version;
        for (let i = 0; i < 3 && now === undefined && !host.disposed(); i += 1) {
          await task.wait(2);
          now = (await ask("hello", {}))?.version;
        }
        if (now !== wanted?.version && !host.disposed()) {
          const out = await ctx.GetService("Process").RunAsync(writer(platform(), host.id + ".js", wanted?.text ?? ""));
          if (!out.ok) {
            host.log("fridge tools: " + String(out.error || out.stderr || "could not write the file").slice(0, 300));
          }
        }
      } while (again);
    } catch (error) {
      host.log("fridge tools: " + String(error));
    } finally {
      busy = false;
    }
  }

  if (typeof server.RpcAsync !== "function" || typeof server.OnEvent !== "function") {
    return { keep: () => {} };
  }
  server.OnEvent("rpc." + host.id + ".call").Connect((event) => {
    if (event.type === "rpc." + host.id + ".call") {
      task.spawn(() => serve(event).catch((error) => host.log("fridge tools: " + String(error))));
    }
  });
  // Turned off: its tools go too. An update or a restart of the plugin leaves them in place.
  ctx.Disposing.Connect((reason) => {
    if (reason === "disable") {
      try {
        ctx.GetService("Process").Spawn({ ...writer(platform(), host.id + ".js", ""), detached: true });
      } catch (error) {
        host.log("fridge tools: " + String(error));
      }
    }
  });
  let was = host.on();
  task.spawn(keep);
  return {
    /** To be called when what `on` looks at may have changed. */
    keep() {
      if (was !== host.on()) {
        was = host.on();
        task.spawn(keep);
      }
    },
  };
}

module.exports = createBridge;
module.exports.writer = writer;
