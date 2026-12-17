const express = require('express');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));

function todayIso(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function createDemoData() {
  return {
    settings: {
      theme: 'dark',
      activeView: 'dashboard',
      activeSubjectId: null,
      activeSubjectTab: 'drive',
      canvasConfig: {
        canvasUrl: 'https://universidadeuropea.instructure.com',
        token: ''
      }
    },
    asignaturas: [],
    bloques_evaluacion: [],
    tareas: [],
    sesiones_asistencia: [],
    apuntes: [
      {
        id: 'ap_1',
        asignatura_id: null,
        carpeta: 'Tema 3 - Grafos',
        titulo: 'Dijkstra_y_A_Estrella.md',
        contenido_md: `# Algoritmo de Dijkstra\n\nEncuentra caminos mínimos desde un nodo origen en grafos con **pesos no negativos**.\n\n## Complejidad\n- Con cola de prioridad (binary heap): \`O((V + E) log V)\`\n\n\`\`\`cpp\npriority_queue<pair<int,int>, vector<pair<int,int>>, greater<>> pq;\ndist[origen] = 0;\npq.push({0, origen});\n\nwhile (!pq.empty()) {\n    auto [d, u] = pq.top(); pq.pop();\n    if (d > dist[u]) continue;\n    for (auto [v, peso] : adj[u]) {\n        if (dist[u] + peso < dist[v]) {\n            dist[v] = dist[u] + peso;\n            pq.push({dist[v], v});\n        }\n    }\n}\n\`\`\`\n\n> Consejo de examen: si hay aristas negativas, usa **Bellman-Ford** (\`O(V · E)\`).\n`,
        updated_at: new Date().toISOString()
      },
      {
        id: 'ap_2',
        asignatura_id: null,
        carpeta: 'Prácticas C',
        titulo: 'Fork_y_Pipes.md',
        contenido_md: `# Procesos y Tuberías en POSIX\n\n- \`fork()\` devuelve \`0\` al proceso hijo y el \`PID\` del hijo al padre.\n- Siempre cerrar los extremos no usados del pipe para evitar bloqueos en \`EOF\`.\n\n\`\`\`c\nint fd[2];\npipe(fd);\nif (fork() == 0) {\n    close(fd[0]); // hijo solo escribe\n    dup2(fd[1], STDOUT_FILENO);\n    close(fd[1]);\n    execlp("ls", "ls", "-la", NULL);\n}\n\`\`\`\n`,
        updated_at: new Date().toISOString()
      },
      {
        id: 'ap_3',
        asignatura_id: null,
        carpeta: 'SQL',
        titulo: 'Chuleta_JOINs_y_Indices.md',
        contenido_md: `# Resumen rápido SQL\n\n| Operación | Qué devuelve |\n| --- | --- |\n| INNER JOIN | Solo filas con coincidencia en ambas tablas |\n| LEFT JOIN | Todas las de la izquierda + coincidencias |\n| EXPLAIN ANALYZE | Plan real de ejecución y uso de índices B-Tree |\n\n- [x] Crear índices sobre claves foráneas frecuentes\n- [ ] Revisar aislamiento \`SERIALIZABLE\` vs \`READ COMMITTED\`\n`,
        updated_at: new Date().toISOString()
      }
    ],
    sesiones_pomodoro: [
      { id: 'pom_1', asignatura_id: null, minutos: 50, fecha: todayIso(-2), nota: 'Implementación Dijkstra' },
      { id: 'pom_2', asignatura_id: null, minutos: 25, fecha: todayIso(-1), nota: 'Depurar pipes en Mini-Shell' },
      { id: 'pom_3', asignatura_id: null, minutos: 25, fecha: todayIso(0), nota: 'Diseño esquema 3FN' }
    ]
  };
}
// Estado en memoria del servidor Express (compatible con Vercel serverless)
let serverState = createDemoData();

// API REST: Obtener estado completo
app.get('/api/state', (_req, res) => {
  res.json(serverState);
});

// API REST: Sincronizar/guardar estado completo
app.put('/api/state', (req, res) => {
  if (!req.body || typeof req.body !== 'object') {
    return res.status(400).json({ ok: false, error: 'Payload inválido' });
  }
  serverState = req.body;
  res.json({ ok: true });
});

// API REST: Restaurar datos demo
app.post('/api/state/reset-demo', (_req, res) => {
  serverState = createDemoData();
  res.json(serverState);
});

// ========================================================================
// API REST: Sincronización con Canvas LMS (Universidad Europea)
// ========================================================================
app.post('/api/canvas/sync', async (req, res) => {
  try {
    const { canvasUrl, token } = req.body || {};
    const baseUrl = (canvasUrl || 'https://universidadeuropea.instructure.com').replace(/\/+$/, '');

    if (!token || typeof token !== 'string') {
      return res.status(400).json({ ok: false, error: 'Introduce tu token de acceso personal de Canvas.' });
    }

    const headers = {
      Authorization: `Bearer ${token.trim()}`,
      Accept: 'application/json'
    };

    // 1. Obtener cursos activos del estudiante
    const coursesRes = await fetch(`${baseUrl}/api/v1/courses?enrollment_state=active&per_page=50`, { headers });
    if (!coursesRes.ok) {
      return res.status(401).json({
        ok: false,
        error: `Canvas rechazó la conexión (HTTP ${coursesRes.status}). Verifica la URL y que el token esté activo.`
      });
    }

    // Cursos y espacios institucionales de Canvas que no se deben importar
    const IGNORED_CANVAS_COURSES = [
      '- grado en ingenieria informatica - (com_20269687)',
      'orientacion educativa, diversidad e inclusion valencia',
      'orientacion educativa, diversidad e inclusion valencia online',
      'school of life',
      'vida universitaria y compromiso social',
      'biblioteca campus madrid',
      'biblioteca campus valencia'
    ];

    const normalizeCourseName = (str) =>
      String(str || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();

    const courses = await coursesRes.json();
    const validCourses = Array.isArray(courses)
      ? courses.filter(c => {
        if (!c || !c.id || !c.name) return false;
        return !IGNORED_CANVAS_COURSES.includes(normalizeCourseName(c.name));
      })
      : [];

    // 2. Descargar grupos de evaluación (pesos) y tareas con notas en paralelo
    const perCourseResults = await Promise.all(
      validCourses.map(async (course) => {
        try {
          const [groupsRes, assignRes] = await Promise.all([
            fetch(`${baseUrl}/api/v1/courses/${course.id}/assignment_groups?per_page=50`, { headers }),
            fetch(`${baseUrl}/api/v1/courses/${course.id}/assignments?include[]=submission&per_page=100`, { headers })
          ]);

          const rawGroups = groupsRes.ok ? await groupsRes.json() : [];
          const assignments = assignRes.ok ? await assignRes.json() : [];

          const groups = Array.isArray(rawGroups)
            ? rawGroups.map(g => ({
              canvas_group_id: `canvas_grp_${g.id}`,
              nombre: g.name || 'Evaluación',
              peso_pct: Number(g.group_weight) || 0,
              curso_nombre: course.name,
              curso_codigo: course.course_code || ''
            }))
            : [];

          const courseTasks = Array.isArray(assignments)
            ? assignments
              .filter(a => {
                if (!a) return false;
                const hasGrade = a.submission && typeof a.submission.score === 'number';
                // Incluir si tiene fecha límite (para calendario) O si ya tiene nota (para Resumen de Notas)
                return Boolean(a.due_at || hasGrade);
              })
              .map((a) => {
                const dueIso = a.due_at ? a.due_at.slice(0, 10) : null;
                const workflow = a.submission?.workflow_state || 'unsubmitted';
                const isSubmitted = workflow === 'submitted' || workflow === 'graded';

                // Normalizar nota de Canvas a escala 0–10 de UniOS
                let normalizedScore = null;
                if (
                  a.submission &&
                  typeof a.submission.score === 'number' &&
                  typeof a.points_possible === 'number' &&
                  a.points_possible > 0
                ) {
                  normalizedScore = Math.round((a.submission.score / a.points_possible) * 1000) / 100;
                }

                // Limpiar etiquetas HTML de la descripción de Canvas
                const cleanDesc = (a.description || '')
                  .replace(/<[^>]+>/g, ' ')
                  .replace(/&nbsp;/g, ' ')
                  .replace(/\s+/g, ' ')
                  .trim()
                  .slice(0, 450);

                return {
                  canvas_id: `canvas_assign_${a.id}`,
                  canvas_group_id: a.assignment_group_id ? `canvas_grp_${a.assignment_group_id}` : null,
                  titulo: a.name,
                  descripcion: cleanDesc,
                  fecha_limite: dueIso,
                  curso_nombre: course.name,
                  curso_codigo: course.course_code || '',
                  entregado: isSubmitted,
                  calificacion: normalizedScore
                };
              })
            : [];

          return { groups, tasks: courseTasks };
        } catch {
          return { groups: [], tasks: [] };
        }
      })
    );

    const groups = perCourseResults.flatMap(r => r.groups);
    const tasks = perCourseResults.flatMap(r => r.tasks);

    return res.json({ ok: true, groups, tasks, ignoredCourses: IGNORED_CANVAS_COURSES });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message || 'Error interno al conectar con Canvas.' });
  }
});

if (!process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`UniOS Express listo en http://localhost:${PORT}`);
  });
}

module.exports = app;