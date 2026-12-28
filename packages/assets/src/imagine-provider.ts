/**
 * One Imagine provider for scene, edit, video, and resume.
 * Signed-in Grok CLI first, configured browser second, paid REST only
 * when the owner explicitly chose it. A failed CLI or browser call never
 * falls through to the paid API. An unsupported feature stays on the
 * current connection.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import type { SpawnLike } from "@hitchhiker/engine";
import {
  ImagineHttpError,
  editImage,
  fetchBytes,
  generateImage,
  pollImage,
  pollVideo,
  projectImageDataUri,
  startEdit,
  startImage,
  startVideo,
  type EditRequest,
  type GeneratedImage,
  type ImageRequest,
  type VideoRequest,
} from "./imagine-http.ts";
import { MissingApiKeyError, readApiKey } from "./keychain.ts";
import {
  ImagineHandsBack,
  browserHandsBackProvider,
  grokCliProvider,
  readMediaSettings,
  type ImaginePageDriver,
  type MediaProvider,
} from "./section-generate.ts";

export type Image = GeneratedImage;

export interface Capabilities {
  provider: "grok-cli" | "browser" | "api" | "none";
  image: boolean;
  edit: boolean;
  video: boolean;
  lastFrame: boolean;
  resume: boolean;
  paid: boolean;
  detail: string;
}

export interface VideoJob {
  id: string;
  url?: string;
  bytes?: Uint8Array;
}

export interface JobResult {
  id: string;
  kind: "image" | "video";
  status: "pending" | "done" | "failed";
  images?: Image[];
  video?: VideoJob;
}

export interface ImagineProvider {
  capabilities(): Promise<Capabilities>;
  generateImage(request: ImageRequest): Promise<Image[]>;
  editImage(request: EditRequest): Promise<Image[]>;
  generateVideo(request: VideoRequest): Promise<VideoJob>;
  resumeJob(id: string): Promise<JobResult>;
  startImageJob?(request: ImageRequest): Promise<{ id: string } | { images: Image[] }>;
  startEditJob?(request: EditRequest): Promise<{ id: string } | { images: Image[] }>;
  startVideoJob?(request: VideoRequest): Promise<{ id: string }>;
}

export interface ImagineProviderDeps {
  spawn?: SpawnLike;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  key?: string;
  sleep?: (ms: number) => Promise<void>;
  browserDriver?: ImaginePageDriver;
  provider?: ImagineProvider;
}

export class ImagineProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImagineProviderError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export async function resolveImagineProvider(
  projectDir: string,
  deps: ImagineProviderDeps = {},
): Promise<ImagineProvider> {
  if (deps.provider !== undefined) return deps.provider;
  const injectedKey = deps.key?.trim() ?? "";
  if (injectedKey !== "" && deps.spawn === undefined) {
    return apiImagineProvider(projectDir, {
      key: injectedKey,
      fetchImpl: deps.fetchImpl ?? fetch,
      sleep: deps.sleep ?? defaultSleep,
    });
  }
  const settings = readMediaSettings(projectDir);
  const steps: ImagineProvider[] = [];
  if (deps.spawn !== undefined) {
    steps.push(
      wrapMediaProvider("grok-cli", grokCliProvider(projectDir, deps.spawn, deps.env ?? process.env), {
        lastFrame: false,
        paid: false,
        detail: "Signed-in Grok CLI. Last-frame pins stay off. Paid API generation stays off.",
      }),
    );
  }
  if (settings.browser) {
    steps.push(
      wrapMediaProvider("browser", browserHandsBackProvider(projectDir, deps.browserDriver), {
        lastFrame: false,
        paid: false,
        detail: "Browser Imagine is on. Last-frame pins stay off. Paid API generation stays off.",
      }),
    );
  }
  if (settings.api || injectedKey !== "") {
    try {
      const key = injectedKey !== "" ? injectedKey : await readOptInKey(deps);
      steps.push(
        apiImagineProvider(projectDir, {
          key,
          fetchImpl: deps.fetchImpl ?? fetch,
          sleep: deps.sleep ?? defaultSleep,
        }),
      );
    } catch (error) {
      if (steps.length === 0) throw error;
    }
  }
  if (steps.length === 0) {
    throw new ImagineProviderError(
      "Sign in to the Grok CLI, turn on browser Imagine, or choose paid API generation. Paid API generation stays off until you choose it.",
    );
  }
  if (steps.length === 1) return steps[0]!;
  return chainImagineProviders(steps);
}

export async function reportImagineCapabilities(
  projectDir: string,
  deps: ImagineProviderDeps = {},
): Promise<Capabilities> {
  try {
    const provider = await resolveImagineProvider(projectDir, deps);
    return provider.capabilities();
  } catch (error) {
    const detail = error instanceof Error && error.message.trim() !== "" ? error.message.trim() : "No Imagine connection.";
    return {
      provider: "none",
      image: false,
      edit: false,
      video: false,
      lastFrame: false,
      resume: false,
      paid: false,
      detail,
    };
  }
}

export function describeImagineConnection(projectDir: string): string {
  const settings = readMediaSettings(projectDir);
  if (settings.api && settings.browser) {
    return "Signed-in Grok CLI first, then browser Imagine. Paid API generation is on only if those connections cannot run. Last-frame pins need the paid API, and unsupported features never switch to it.";
  }
  if (settings.api) {
    return "Signed-in Grok CLI first. Paid API generation is on only if the CLI cannot run. Last-frame pins need the paid API, and unsupported features never switch to it.";
  }
  if (settings.browser) {
    return "Signed-in Grok CLI first, then browser Imagine. Last-frame pins stay off. Paid API generation stays off.";
  }
  return "Signed-in Grok CLI. Last-frame pins stay off. Paid API generation stays off until you choose it.";
}

async function readOptInKey(deps: ImagineProviderDeps): Promise<string> {
  try {
    return await readApiKey({
      ...(deps.env === undefined ? {} : { env: deps.env }),
    });
  } catch (error) {
    if (error instanceof MissingApiKeyError) {
      throw new ImagineProviderError("Paid API generation is on, and no xAI API key is saved.");
    }
    throw error;
  }
}

function chainImagineProviders(steps: readonly ImagineProvider[]): ImagineProvider {
  return {
    async capabilities() {
      const first = steps[0];
      if (first === undefined) {
        return {
          provider: "none",
          image: false,
          edit: false,
          video: false,
          lastFrame: false,
          resume: false,
          paid: false,
          detail: "No Imagine connection.",
        };
      }
      const caps = await first.capabilities();
      const names = [];
      for (const step of steps) names.push((await step.capabilities()).provider);
      return {
        ...caps,
        detail: `${caps.detail} Order: ${names.join(", then ")}.`,
      };
    },
    generateImage(request) {
      return runChain(steps, "image", (provider) => provider.generateImage(request));
    },
    editImage(request) {
      return runChain(steps, "edit", (provider) => provider.editImage(request));
    },
    generateVideo(request) {
      return runChain(steps, "video", (provider) => provider.generateVideo(request));
    },
    resumeJob(id) {
      return runChain(steps, "resume", (provider) => provider.resumeJob(id));
    },
    async startImageJob(request) {
      const paid = await paidStep(steps);
      if (paid?.startImageJob === undefined) {
        const images = await runChain(steps, "image", (provider) => provider.generateImage(request));
        return { images };
      }
      const caps = await (steps[0]?.capabilities() ?? paid.capabilities());
      if (!caps.paid) {
        const images = await runChain(steps, "image", (provider) => provider.generateImage(request));
        return { images };
      }
      return paid.startImageJob(request);
    },
    async startEditJob(request) {
      const paid = await paidStep(steps);
      if (paid?.startEditJob === undefined) {
        const images = await runChain(steps, "edit", (provider) => provider.editImage(request));
        return { images };
      }
      const caps = await (steps[0]?.capabilities() ?? paid.capabilities());
      if (!caps.paid) {
        const images = await runChain(steps, "edit", (provider) => provider.editImage(request));
        return { images };
      }
      return paid.startEditJob(request);
    },
    async startVideoJob(request) {
      const paid = await paidStep(steps);
      if (paid?.startVideoJob === undefined) {
        const video = await runChain(steps, "video", (provider) => provider.generateVideo(request));
        return { id: video.id };
      }
      const caps = await (steps[0]?.capabilities() ?? paid.capabilities());
      if (!caps.paid) {
        const video = await runChain(steps, "video", (provider) => provider.generateVideo(request));
        return { id: video.id };
      }
      return paid.startVideoJob(request);
    },
  };
}

async function paidStep(steps: readonly ImagineProvider[]): Promise<ImagineProvider | undefined> {
  for (const step of steps) {
    const caps = await step.capabilities();
    if (caps.paid) return step;
  }
  return undefined;
}

async function runChain<T>(
  steps: readonly ImagineProvider[],
  feature: "image" | "edit" | "video" | "resume",
  run: (provider: ImagineProvider) => Promise<T>,
): Promise<T> {
  let last: unknown = new ImagineProviderError("No Imagine connection.");
  let skippedUnsupported = false;
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    if (step === undefined) continue;
    const caps = await step.capabilities();
    if (!supports(caps, feature)) {
      last = new ImagineProviderError(unsupportedMessage(feature, caps.paid));
      skippedUnsupported = true;
      const next = steps[index + 1];
      const nextPaid = next === undefined ? false : (await next.capabilities()).paid;
      if (caps.paid || next === undefined || nextPaid) throw last;
      continue;
    }
    try {
      return await run(step);
    } catch (error) {
      if (error instanceof ImagineHandsBack) throw error;
      last = error;
      skippedUnsupported = false;
      const next = steps[index + 1];
      if (next === undefined) throw error;
    }
  }
  if (skippedUnsupported) {
    throw last instanceof Error
      ? last
      : new ImagineProviderError("This Imagine connection cannot do that. Paid API generation stays off.");
  }
  throw last instanceof Error ? last : new ImagineProviderError("No Imagine connection.");
}

function supports(caps: Capabilities, feature: "image" | "edit" | "video" | "resume"): boolean {
  if (feature === "image") return caps.image;
  if (feature === "edit") return caps.edit;
  if (feature === "video") return caps.video;
  return caps.resume;
}

function unsupportedMessage(feature: "image" | "edit" | "video" | "resume", paid: boolean): string {
  const paidLine = paid ? "" : " Paid API generation stays off.";
  if (feature === "edit") return `This Imagine connection cannot edit a picture.${paidLine}`;
  if (feature === "video") return `This Imagine connection cannot draw a transition.${paidLine}`;
  if (feature === "resume") return `This Imagine connection cannot resume that job.${paidLine}`;
  return `This Imagine connection cannot draw a picture.${paidLine}`;
}

function wrapMediaProvider(
  name: Capabilities["provider"],
  media: MediaProvider,
  flags: { lastFrame: boolean; paid: boolean; detail: string },
): ImagineProvider {
  return {
    async capabilities() {
      return {
        provider: name,
        image: true,
        edit: media.editImage !== undefined,
        video: media.startVideo !== undefined,
        lastFrame: flags.lastFrame,
        resume: media.pollVideo !== undefined || media.pollImage !== undefined,
        paid: flags.paid,
        detail: flags.detail,
      };
    },
    async generateImage(request) {
      return media.generateImage({
        model: request.model,
        prompt: request.prompt,
        aspect: request.aspect,
        n: request.n,
      });
    },
    async editImage(request) {
      if (media.editImage === undefined) {
        throw new ImagineProviderError("This Imagine connection cannot edit a picture. Paid API generation stays off.");
      }
      const edited = await media.editImage(request);
      return edited.images;
    },
    async generateVideo(request) {
      if (media.startVideo === undefined || media.pollVideo === undefined) {
        throw new ImagineProviderError("This Imagine connection cannot draw a transition. Paid API generation stays off.");
      }
      const started = await media.startVideo({
        model: request.model,
        prompt: request.prompt,
        seconds: request.seconds,
        resolution: request.resolution,
        ...(request.aspect === undefined ? {} : { aspect: request.aspect }),
        ...(request.image === undefined ? {} : { image: request.image }),
        ...(request.lastFrame === undefined || !flags.lastFrame ? {} : { lastFrame: request.lastFrame }),
        ...(request.generateAudio === undefined ? {} : { generateAudio: request.generateAudio }),
      });
      const polled = await media.pollVideo(started.id);
      return videoFromPoll(started.id, polled);
    },
    async resumeJob(id) {
      if (media.pollImage !== undefined) {
        try {
          const images = await media.pollImage(id);
          return { id, kind: "image", status: "done", images };
        } catch {
          // Fall through to a local video path or a video poll.
        }
      }
      if (media.pollVideo !== undefined) {
        const polled = await media.pollVideo(id);
        return { id, kind: "video", status: "done", video: videoFromPoll(id, polled) };
      }
      try {
        const bytes = readFileSync(id);
        return { id, kind: "video", status: "done", video: { id, bytes } };
      } catch {
        throw new ImagineProviderError("That Imagine job cannot be resumed on this connection.");
      }
    },
  };
}

function apiImagineProvider(
  projectDir: string,
  deps: { key: string; fetchImpl: typeof fetch; sleep: (ms: number) => Promise<void> },
): ImagineProvider {
  const http = { key: deps.key, fetchImpl: deps.fetchImpl };
  const poll = { ...http, sleep: deps.sleep };
  return {
    async capabilities() {
      return {
        provider: "api",
        image: true,
        edit: true,
        video: true,
        lastFrame: true,
        resume: true,
        paid: true,
        detail: "Paid xAI Imagine API. This path spends only after you confirm.",
      };
    },
    async generateImage(request) {
      return generateImage(request, http);
    },
    async editImage(request) {
      const sources: string[] = [];
      for (const source of request.sources) sources.push(await projectImageDataUri(projectDir, source));
      return editImage({ ...request, sources }, http);
    },
    async startImageJob(request) {
      return startImage(request, http);
    },
    async startEditJob(request) {
      const sources: string[] = [];
      for (const source of request.sources) sources.push(await projectImageDataUri(projectDir, source));
      return startEdit({ ...request, sources }, http);
    },
    async startVideoJob(request) {
      return startVideo(await encodeVideo(projectDir, request), http);
    },
    async generateVideo(request) {
      const started = await startVideo(await encodeVideo(projectDir, request), http);
      const done = await pollVideo(started.id, poll);
      const downloaded = await fetchBytes(done.url, http);
      return { id: started.id, url: done.url, bytes: downloaded.bytes };
    },
    async resumeJob(id) {
      try {
        const images = await pollImage(id, poll);
        return { id, kind: "image", status: "done", images };
      } catch (error) {
        if (!(error instanceof ImagineHttpError) && !(error instanceof Error)) throw error;
      }
      const done = await pollVideo(id, poll);
      const downloaded = await fetchBytes(done.url, http);
      return { id, kind: "video", status: "done", video: { id, url: done.url, bytes: downloaded.bytes } };
    },
  };
}

async function encodeVideo(projectDir: string, request: VideoRequest): Promise<VideoRequest> {
  const next: VideoRequest = { ...request };
  if (request.image !== undefined) next.image = await projectImageDataUri(projectDir, request.image);
  if (request.lastFrame !== undefined) next.lastFrame = await projectImageDataUri(projectDir, request.lastFrame);
  return next;
}

function videoFromPoll(id: string, polled: { url?: string; bytes?: Uint8Array }): VideoJob {
  const job: VideoJob = { id };
  if (polled.url !== undefined) job.url = polled.url;
  if (polled.bytes !== undefined) job.bytes = polled.bytes;
  return job;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function mediaSettingsPath(projectDir: string): string {
  return path.join(projectDir, ".hitchhiker", "assets", "media.json");
}

/** startImage and startEdit stay available for deferred paid recovery. */
export { startEdit, startImage };
