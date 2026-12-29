/**
 * Spec 029 S7. hh doctor reports ffmpeg. Offline scripted runner, no network.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { doctor, formatDoctor, type CommandResult, type CommandRunner } from "../src/doctor.ts";

function command(status: number | null, stdout = "", stderr = "", errorCode: string | null = null): CommandResult {
  return { status, stdout, stderr, errorCode };
}

function scripted(map: Record<string, CommandResult>): CommandRunner {
  return {
    run(commandName, args) {
      const key = [commandName, ...args].join(" ");
      return map[key] ?? command(null, "", "", "ENOENT");
    },
  };
}

test("hh doctor reports ffmpeg when it is installed", async () => {
  const outcome = await doctor({
    nodeVersion: "v22.0.0",
    runner: scripted({
      "git --version": command(0, "git version 2.49.0\n"),
      "ffmpeg -version": command(0, "ffmpeg version 6.1\n"),
    }),
  });
  assert.equal(outcome.report.ffmpegOk, true);
  assert.match(formatDoctor(outcome.report), /^ffmpeg: installed$/m);
});

test("hh doctor reports ffmpeg when it is missing", async () => {
  const outcome = await doctor({
    nodeVersion: "v22.0.0",
    runner: scripted({
      "git --version": command(0, "git version 2.49.0\n"),
    }),
  });
  assert.equal(outcome.report.ffmpegOk, false);
  assert.match(formatDoctor(outcome.report), /^ffmpeg: not installed$/m);
});
