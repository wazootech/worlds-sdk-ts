import { expect, test } from "bun:test";
import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "n3";
import { AsyncQuadStream, type QuadSource } from "./async-quad-stream.ts";

const { namedNode, quad } = DataFactory;
const quads = ["a", "b", "c", "d"].map((name) =>
  quad(namedNode(`urn:${name}`), namedNode("urn:p"), namedNode("urn:o")),
);

/** Probe counts how a source was used. */
interface Probe {
  opened: number;
  pulled: number;
  finished: boolean;
}

async function* slowly(items: rdfjs.Quad[]): AsyncGenerator<rdfjs.Quad> {
  for (const item of items) {
    await new Promise((resolve) => setTimeout(resolve, 1));
    yield item;
  }
}

const sources: Record<
  string,
  (items: rdfjs.Quad[]) => AsyncIterable<rdfjs.Quad> | Iterable<rdfjs.Quad>
> = {
  sync: (items) => items,
  async: slowly,
};

function probed(open: () => AsyncIterable<rdfjs.Quad> | Iterable<rdfjs.Quad>) {
  const probe: Probe = { opened: 0, pulled: 0, finished: false };
  const source: QuadSource = () => {
    probe.opened++;
    return (async function* () {
      for await (const item of open()) {
        probe.pulled++;
        yield item;
      }
      probe.finished = true;
    })();
  };
  return { probe, stream: new AsyncQuadStream(source) };
}

const names = (items: rdfjs.Quad[]) => items.map((item) => item.subject.value);
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

function collect(stream: AsyncQuadStream): Promise<rdfjs.Quad[]> {
  return new Promise((resolve, reject) => {
    const out: rdfjs.Quad[] = [];
    stream.on("data", (item) => out.push(item));
    stream.on("end", () => resolve(out));
    stream.on("error", reject);
  });
}

for (const [kind, of] of Object.entries(sources)) {
  test(`flow mode emits every quad, then end (${kind})`, async () => {
    const { stream } = probed(() => of(quads));
    expect(names(await collect(stream))).toEqual(names(quads));
  });

  test(`pull mode reads every quad, then ends (${kind})`, async () => {
    const { stream } = probed(() => of(quads));
    const out: rdfjs.Quad[] = [];
    await new Promise<void>((resolve) => {
      stream.on("readable", () => {
        let item: rdfjs.Quad | null;
        while ((item = stream.read()) !== null) out.push(item);
      });
      stream.on("end", resolve);
    });
    expect(names(out)).toEqual(names(quads));
  });

  test(`only an end listener reads the source to its end (${kind})`, async () => {
    const { probe, stream } = probed(() => of(quads));
    await new Promise<void>((resolve) => stream.on("end", resolve));
    expect(probe.finished).toBe(true);
  });

  for (const error of [undefined, new Error("stop")]) {
    test(`destroy in a listener asks for no more quads (${kind}, ${error})`, async () => {
      const { probe, stream } = probed(() => of(quads));
      const seen: unknown[] = [];
      const events: string[] = [];
      stream.on("error", (failure) => seen.push(failure));
      stream.on("end", () => events.push("end"));
      stream.on("data", () => {
        events.push("data");
        stream.destroy(error);
      });
      await settle();
      expect(events).toEqual(["data"]);
      expect(probe.pulled).toBe(1);
      expect(seen).toEqual(error ? [error] : []);
      expect(stream.read()).toBeNull();
    });
  }
}

test("a source is not opened before a listener attaches, nor after destroy", async () => {
  const { probe, stream } = probed(() => quads);
  await settle();
  expect(probe.opened).toBe(0);
  stream.on("data", () => {});
  stream.destroy();
  await settle();
  expect(probe.opened).toBe(0);
});

test("a source failure emits error and no end", async () => {
  const stream = new AsyncQuadStream(async function* () {
    yield quads[0]!;
    throw new Error("read failed");
  });
  const events: string[] = [];
  await new Promise<void>((resolve) => {
    stream.on("data", () => events.push("data"));
    stream.on("end", () => events.push("end"));
    stream.on("error", (error) => {
      events.push(error.message);
      resolve();
    });
  });
  await settle();
  expect(events).toEqual(["data", "read failed"]);
});

test("a data listener added in pull mode gets the buffered quads", async () => {
  const stream = new AsyncQuadStream(() => quads);
  expect(stream.read()).toBeNull();
  await settle();
  expect(stream.read()?.subject.value).toBe("urn:a");
  expect(names(await collect(stream))).toEqual(names(quads.slice(1)));
});

test("a data listener added after readable keeps the source order", async () => {
  // next() resolves at once, so new quads race the buffered ones.
  const source: QuadSource = () => ({
    [Symbol.asyncIterator]() {
      let i = 0;
      return {
        next: () =>
          Promise.resolve(
            i < quads.length
              ? { done: false as const, value: quads[i++]! }
              : { done: true as const, value: undefined },
          ),
      };
    },
  });
  const stream = new AsyncQuadStream(source);
  const seen: rdfjs.Quad[] = [];
  const done = new Promise((resolve) =>
    stream.on("end", () => resolve(undefined)),
  );
  stream.once("readable", () => {
    queueMicrotask(() => stream.on("data", (q) => seen.push(q)));
  });
  await done;
  expect(names(seen)).toEqual(names(quads));
});

test("a once listener that removes itself does not skip its neighbour", async () => {
  const stream = new AsyncQuadStream(() => quads);
  const calls: string[] = [];
  stream.once("data", () => calls.push("once"));
  stream.on("data", () => calls.push("on"));
  await new Promise<void>((resolve) => stream.on("end", resolve));
  expect(calls).toEqual(["once", "on", "on", "on", "on"]);
  expect(stream.listenerCount("data")).toBe(1);
});

test("pull mode stops asking the source a highWaterMark past what was read", async () => {
  const many = Array.from({ length: 100 }, (_, index) => quads[index % 4]!);
  let pulled = 0;
  const limited = new AsyncQuadStream(
    function* () {
      for (const item of many) {
        pulled++;
        yield item;
      }
    },
    { highWaterMark: 4 },
  );
  expect(limited.read()).toBeNull();
  await settle();
  expect(pulled).toBe(4);
  for (let index = 0; index < 3; index++) limited.read();
  await settle();
  expect(pulled).toBe(7);
  const rest: rdfjs.Quad[] = [];
  await new Promise<void>((resolve) => {
    limited.on("readable", () => {
      let next: rdfjs.Quad | null;
      while ((next = limited.read()) !== null) rest.push(next);
    });
    limited.on("end", resolve);
  });
  expect(pulled).toBe(100);
  expect(rest.length).toBe(97);
});

test("once, addListener and prependListener start the stream like on", async () => {
  for (const method of ["once", "addListener", "prependListener"] as const) {
    const stream = new AsyncQuadStream(() => quads);
    const first = await new Promise<rdfjs.Quad>((resolve) =>
      stream[method]("data", resolve),
    );
    expect(first.subject.value).toBe("urn:a");
  }
});
