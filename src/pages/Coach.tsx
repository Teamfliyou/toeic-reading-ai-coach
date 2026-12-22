// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useCallback, useEffect, useMemo, useState } from "react";
import TopNav from "@/components/TopNav";
import CourseView from "@/components/CourseView";
import categories from "../../data/categories.json";
import { useAuth } from "@/lib/AuthContext";
import { useOnline } from "@/lib/online";
import { DATA_EVENT, myAttempts } from "@/lib/tracker";
import { analyzeErrors, wrongSince, type ErrorTheme } from "@/lib/errorProfile";
import { deleteCourse, generateCourse, loadCourses, readLocalCourses, type Course } from "@/lib/courses";
import "./lexora.css";

const LABELS = new Map(categories.map((c) => [c.id, c.label]));
const labelOf = (category: string) => LABELS.get(category) ?? category;
const dateFr = (iso: string) => new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "long" });

/** Mon coach : analyse de mes erreurs récurrentes et cours dédiés rédigés par le professeur IA. */
export default function Coach() {
  const { user } = useAuth();
  const online = useOnline();
  const [version, setVersion] = useState(0);
  const [courses, setCourses] = useState<Course[]>(() => readLocalCourses());
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const refresh = () => setVersion((v) => v + 1);
    window.addEventListener(DATA_EVENT, refresh);
    return () => window.removeEventListener(DATA_EVENT, refresh);
  }, []);
  useEffect(() => {
    let alive = true;
    void loadCourses().then((list) => alive && setCourses(list));
    return () => {
      alive = false;
    };
  }, [user?.id]);

  // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` et l'utilisateur déclenchent la relecture du stockage local
  const attempts = useMemo(() => myAttempts(), [version, user?.id]);
  const themes = useMemo(() => analyzeErrors(attempts).filter((t) => t.wrong >= 2), [attempts]);
  const analysed = useMemo(() => themes.reduce((n, t) => n + t.wrong, 0), [themes]);
  const recurring = themes.filter((t) => t.recurring);
  const latestFor = (category: string) => courses.find((c) => c.category === category) ?? null;
  const opened = courses.find((c) => c.key === openKey) ?? null;

  const make = useCallback(async (theme: ErrorTheme) => {
    setBusy(theme.category);
    setError(null);
    const result = await generateCourse(theme.category, theme.mistakes);
    setBusy(null);
    if (result.error || !result.course) {
      setError(result.error ?? "Impossible de générer le cours.");
      return;
    }
    const created = result.course;
    setCourses((list) => [created, ...list.filter((c) => c.key !== created.key)]);
    setOpenKey(created.key);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const remove = async (course: Course) => {
    if (!window.confirm("Supprimer ce cours ?")) return;
    await deleteCourse(course);
    setCourses((list) => list.filter((c) => c.key !== course.key));
    if (openKey === course.key) setOpenKey(null);
  };

  return (
    <div className="lexora-page">
      <TopNav active="coach" />
      <main className="lexora-shell lexora-content">
        <p className="lexora-eyebrow">Mon professeur personnel</p>
        <h1 className="lexora-heading">Mon coach</h1>
        <p className="lexora-muted">
          Chaque erreur est enregistrée. Quand les mêmes pièges reviennent, votre professeur les analyse et rédige un cours fait pour vous.
        </p>

        {opened ? (
          <>
            <div className="lexora-actions" style={{ margin: "22px 0 14px" }}>
              <button type="button" className="lexora-secondary" onClick={() => setOpenKey(null)}>← Retour à mes erreurs</button>
              <button type="button" className="lexora-secondary" onClick={() => void remove(opened)}>Supprimer ce cours</button>
            </div>
            <CourseView course={opened} label={labelOf(opened.category)} />
          </>
        ) : (
          <>
            <section className="lexora-stats" aria-label="Bilan">
              <div className="lexora-card"><p className="lexora-statlabel">Erreurs analysées (60 j)</p><p className="lexora-statvalue">{analysed}</p></div>
              <div className="lexora-card"><p className="lexora-statlabel">Thèmes récurrents</p><p className="lexora-statvalue">{recurring.length}</p></div>
              <div className="lexora-card"><p className="lexora-statlabel">Cours dédiés</p><p className="lexora-statvalue">{courses.length}</p></div>
            </section>

            {error && <p role="alert" className="lexora-notice">{error}</p>}
            {!online && <p role="status" className="lexora-notice">Hors ligne : vos cours déjà créés restent lisibles, mais un nouveau cours demande une connexion.</p>}

            {themes.length === 0 ? (
              <section className="lexora-hero" style={{ marginTop: 10 }}>
                <div>
                  <h2>Pas encore assez d'erreurs à analyser</h2>
                  <p className="lexora-muted">Faites quelques séries d'exercices : dès qu'un type de piège revient, votre coach vous proposera un cours dédié.</p>
                </div>
                <a className="lexora-primary" href="#/adaptive">S'entraîner →</a>
              </section>
            ) : (
              <section aria-label="Mes erreurs par thème" style={{ display: "grid", gap: 14 }}>
                {themes.slice(0, 8).map((theme) => {
                  const course = latestFor(theme.category);
                  const fresh = course ? wrongSince(attempts, theme.category, course.createdAt) : 0;
                  const working = busy === theme.category;
                  return (
                    <div key={theme.category} className="lexora-card coach-theme">
                      <div>
                        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                          <h3 style={{ margin: 0, fontSize: 19 }}>{labelOf(theme.category)}</h3>
                          {theme.recurring && <span className="lexora-badge">Récurrente</span>}
                        </div>
                        <p className="lexora-muted" style={{ margin: "6px 0 0" }}>
                          {theme.wrong} erreur{theme.wrong > 1 ? "s" : ""} sur {theme.total} réponse{theme.total > 1 ? "s" : ""} · {theme.errorRate} % d'erreurs · dernière le {dateFr(theme.lastWrongAt)}
                        </p>
                        {course && (
                          <p className="lexora-subtle" style={{ margin: "6px 0 0" }}>
                            Cours du {dateFr(course.createdAt)}{fresh >= 3 ? ` · ${fresh} nouvelles erreurs depuis : pensez à l'actualiser` : ""}
                          </p>
                        )}
                      </div>
                      <div className="coach-actions">
                        {course && <button type="button" className="lexora-secondary" onClick={() => setOpenKey(course.key)}>Ouvrir mon cours</button>}
                        <button type="button" className={course && fresh < 3 ? "lexora-secondary" : "lexora-primary"} disabled={Boolean(busy) || !online} onClick={() => void make(theme)}>
                          {working ? "Rédaction en cours…" : course ? "Actualiser le cours" : "Générer mon cours dédié →"}
                        </button>
                      </div>
                      {working && <p role="status" className="lexora-subtle" style={{ gridColumn: "1 / -1", margin: 0 }}>Votre professeur analyse vos erreurs et prépare le cours (10 à 30 secondes)…</p>}
                    </div>
                  );
                })}
              </section>
            )}

            {courses.length > 0 && (
              <section className="lexora-card" style={{ marginTop: 22 }}>
                <h2 style={{ fontSize: 19 }}>Mes cours</h2>
                <div className="lexora-rows" style={{ display: "grid", gap: 10 }}>
                  {courses.map((course) => (
                    <div key={course.key} className="coach-theme" style={{ padding: 0, border: 0 }}>
                      <button type="button" className="lexora-secondary" style={{ justifyContent: "flex-start", textAlign: "left", flex: 1 }} onClick={() => { setOpenKey(course.key); window.scrollTo({ top: 0 }); }}>
                        {course.title} <span className="lexora-subtle" style={{ marginLeft: 8 }}>{labelOf(course.category)} · {dateFr(course.createdAt)}</span>
                      </button>
                      <button type="button" className="lexora-secondary" aria-label={`Supprimer ${course.title}`} onClick={() => void remove(course)}>Supprimer</button>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
