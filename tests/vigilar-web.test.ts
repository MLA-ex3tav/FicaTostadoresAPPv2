import { describe, expect, it } from "vitest";
import {
  elegirAccionRescate,
  esCaidaStatus,
} from "../.github/scripts/vigilar-web.mjs";

const HORA = 60 * 60_000;
const MIN = 60_000;

describe("vigilar-web", () => {
  it("detecta códigos de caída y descarta 200/401/429", () => {
    expect(esCaidaStatus(200)).toBe(false);
    expect(esCaidaStatus(401)).toBe(false);
    expect(esCaidaStatus(429)).toBe(false);
    expect(esCaidaStatus(404)).toBe(true);
    expect(esCaidaStatus(500)).toBe(true);
    expect(esCaidaStatus(503)).toBe(true);
  });

  it("espera si hay una publicación en curso o reciente (< 25 min)", () => {
    const ahora = 1_700_000_000_000;
    const res = elegirAccionRescate({
      ahora,
      deploy: { id: "d_cur", createdAt: ahora - 10 * MIN },
      deployments: [{ uid: "d_cur", state: "READY", created: ahora - 10 * MIN }],
    });
    expect(res.accion).toBe("esperar");

    const building = elegirAccionRescate({
      ahora,
      deploy: { id: "d_cur", createdAt: ahora - 5 * HORA },
      deployments: [{ uid: "d_new", state: "BUILDING", created: ahora - 5 * HORA }],
    });
    expect(building.accion).toBe("esperar");
  });

  it("hace rollback inmediato si el deploy actual es reciente (< 2 h) y hay uno sano anterior", () => {
    const ahora = 1_700_000_000_000;
    const res = elegirAccionRescate({
      ahora,
      deploy: {
        id: "d_bad",
        createdAt: ahora - 45 * MIN,
        meta: { githubCommitSha: "sha_bad" },
      },
      deployments: [
        { uid: "d_bad", state: "READY", created: ahora - 45 * MIN, meta: { githubCommitSha: "sha_bad" } },
        { uid: "d_good", state: "READY", created: ahora - 6 * HORA, meta: { githubCommitSha: "sha_good" } },
      ],
    });
    expect(res.accion).toBe("rollback");
    expect(res.targetId).toBe("d_good");
  });

  it("hace redeploy primero si el deploy lleva horas funcionando bien", () => {
    const ahora = 1_700_000_000_000;
    const res = elegirAccionRescate({
      ahora,
      deploy: {
        id: "d_stable",
        createdAt: ahora - 12 * HORA,
        meta: { githubCommitSha: "sha_stable" },
      },
      deployments: [
        { uid: "d_stable", state: "READY", created: ahora - 12 * HORA, meta: { githubCommitSha: "sha_stable" } },
        { uid: "d_prev", state: "READY", created: ahora - 48 * HORA, meta: { githubCommitSha: "sha_prev" } },
      ],
    });
    expect(res.accion).toBe("redeploy");
    expect(res.targetId).toBe("d_stable");
  });

  it("escala a rollback si el redeploy anterior no recuperó la web", () => {
    const ahora = 1_700_000_000_000;
    const res = elegirAccionRescate({
      ahora,
      deploy: {
        id: "d_rescate",
        createdAt: ahora - 40 * MIN,
        meta: { rescate: "1", action: "redeploy", githubCommitSha: "sha_bad" },
      },
      deployments: [
        { uid: "d_rescate", state: "READY", created: ahora - 40 * MIN, meta: { rescate: "1", action: "redeploy", githubCommitSha: "sha_bad" } },
        { uid: "d_prev", state: "READY", created: ahora - 10 * HORA, meta: { githubCommitSha: "sha_prev" } },
      ],
    });
    expect(res.accion).toBe("rollback");
    expect(res.targetId).toBe("d_prev");
  });

  it("aborta tras agotar el límite diario de rescates", () => {
    const ahora = 1_700_000_000_000;
    const res = elegirAccionRescate({
      ahora,
      deploy: { id: "d3", createdAt: ahora - 2 * HORA, meta: { rescate: "1" } },
      deployments: [
        { uid: "d3", state: "READY", created: ahora - 2 * HORA, meta: { rescate: "1" } },
        { uid: "d2", state: "READY", created: ahora - 5 * HORA, meta: { rescate: "1" } },
        { uid: "d1", state: "READY", created: ahora - 8 * HORA, meta: { rescate: "1" } },
      ],
    });
    expect(res.accion).toBe("abortar");
  });
});
