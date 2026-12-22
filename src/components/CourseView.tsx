// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useState } from "react";
import type { Course, CourseExercise, ChoiceKey } from "@/lib/courses";

const KEYS: ChoiceKey[] = ["A", "B", "C", "D"];

function Exercise({ exercise, index }: { exercise: CourseExercise; index: number }) {
  const [picked, setPicked] = useState<ChoiceKey | null>(null);
  return (
    <div className="coach-exercise">
      <p><strong>{index + 1}.</strong> {exercise.question}</p>
      <div className="coach-choices" role="group" aria-label={`Exercice ${index + 1}`}>
        {KEYS.map((key) => {
          const state = picked === null ? "" : key === exercise.answer ? " is-right" : key === picked ? " is-wrong" : "";
          return (
            <button key={key} type="button" className={`lexora-wf-opt${state}`} disabled={picked !== null} onClick={() => setPicked(key)}>
              <strong>{key}.</strong> {exercise.options[key]}
            </button>
          );
        })}
      </div>
      {picked !== null && (
        <p role="status" className="lexora-subtle" style={{ marginTop: 10 }}>
          {picked === exercise.answer ? "✓ Bonne réponse. " : `✗ La bonne réponse était ${exercise.answer}. `}
          {exercise.why}
        </p>
      )}
    </div>
  );
}

/** Cours dédié : diagnostic des erreurs, règles, pièges, méthode et exercices corrigés. */
export default function CourseView({ course, label }: { course: Course; label: string }) {
  return (
    <article className="lexora-card lexora-lesson" aria-label={course.title}>
      <p className="lexora-eyebrow">Cours dédié · {label}</p>
      <h2 style={{ fontSize: 28, letterSpacing: "-.02em" }}>{course.title}</h2>

      <section className="coach-block coach-diagnostic">
        <h3>Ce que votre professeur a remarqué</h3>
        <p>{course.diagnostic}</p>
        <p className="lexora-subtle">Analyse basée sur {course.mistakesCount} de vos réponses fausses.</p>
      </section>

      <section className="coach-block">
        <h3>Les règles à retenir</h3>
        {course.rules.map((rule, i) => (
          <div key={i} className="coach-rule">
            <h4>{i + 1}. {rule.title}</h4>
            <p>{rule.explanation}</p>
            {rule.example && <p className="coach-example">{rule.example}</p>}
          </div>
        ))}
      </section>

      {course.traps.length > 0 && (
        <section className="coach-block">
          <h3>Les pièges du TOEIC</h3>
          <ul>{course.traps.map((trap, i) => <li key={i}>{trap}</li>)}</ul>
        </section>
      )}

      {course.method && (
        <section className="coach-block">
          <h3>Ma méthode</h3>
          <p>{course.method}</p>
        </section>
      )}

      <section className="coach-block">
        <h3>À vous de jouer</h3>
        {course.exercises.map((exercise, i) => <Exercise key={i} exercise={exercise} index={i} />)}
      </section>

      {course.goal && <p className="coach-goal"><strong>Objectif de votre prochaine séance :</strong> {course.goal}</p>}
    </article>
  );
}
