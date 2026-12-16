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
  const sub1 = 'asig_eda';
  const sub2 = 'asig_so';
  const sub3 = 'asig_bd';

  return {
    settings: {
      theme: 'dark',
      activeView: 'dashboard',
      activeSubjectId: null,
      activeSubjectTab: 'drive'
    },
    asignaturas: [
      {
        id: sub1,
        nombre: 'Estructuras de Datos y Algoritmos',
        codigo: 'EDA-201',
        profesor: 'Dr. Carlos Mendoza',
        creditos: 6,
        color_hex: '#6366f1',
        ruta_carpeta: '',
        min_asistencia_pct: 80,
        total_clases_curso: 28,
        nota_objetivo: 7.5
      },
      {
        id: sub2,
        nombre: 'Sistemas Operativos',
        codigo: 'SO-204',
        profesor: 'Dra. Elena Navarro',
        creditos: 6,
        color_hex: '#10b981',
        ruta_carpeta: '',
        min_asistencia_pct: 80,
        total_clases_curso: 26,
        nota_objetivo: 6.5
      },
      {
        id: sub3,
        nombre: 'Bases de Datos',
        codigo: 'BD-208',
        profesor: 'Ing. Javier Ruiz',
        creditos: 6,
        color_hex: '#f59e0b',
        ruta_carpeta: '',
        min_asistencia_pct: 75,
        total_clases_curso: 24,
        nota_objetivo: 8.0
      }
    ],
    bloques_evaluacion: [
      { id: 'blq_eda_prac', asignatura_id: sub1, nombre: 'Prácticas en C++', peso_pct: 40, nota_minima_bloque: 4.0 },
      { id: 'blq_eda_parc', asignatura_id: sub1, nombre: 'Parcial Grafos', peso_pct: 20, nota_minima_bloque: null },
      { id: 'blq_eda_fin', asignatura_id: sub1, nombre: 'Examen Final', peso_pct: 40, nota_minima_bloque: 4.5 },

      { id: 'blq_so_lab', asignatura_id: sub2, nombre: 'Laboratorios Shell/Hilos', peso_pct: 45, nota_minima_bloque: 5.0 },
      { id: 'blq_so_fin', asignatura_id: sub2, nombre: 'Examen Final', peso_pct: 55, nota_minima_bloque: 4.0 },

      { id: 'blq_bd_sql', asignatura_id: sub3, nombre: 'Proyecto SQL + Diseño ER', peso_pct: 50, nota_minima_bloque: 4.5 },
      { id: 'blq_bd_fin', asignatura_id: sub3, nombre: 'Prueba Teórica Final', peso_pct: 50, nota_minima_bloque: 4.0 }
    ],
    tareas: [
      {
        id: 'tar_1',
        asignatura_id: sub1,
        bloque_id: 'blq_eda_prac',
        titulo: 'Práctica 1: Árboles AVL y rotaciones',
        descripcion: 'Implementar inserción, borrado y factor de equilibrio en O(log n).',
        estado_kanban: 'entregado',
        prioridad: 'alta',
        fecha_limite: todayIso(-6),
        calificacion: 8.4
      },
      {
        id: 'tar_2',
        asignatura_id: sub1,
        bloque_id: 'blq_eda_parc',
        titulo: 'Parcial Tema 1–3 (Complejidad y Grafos)',
        descripcion: 'Repasar Dijkstra, Bellman-Ford y detección de ciclos.',
        estado_kanban: 'entregado',
        prioridad: 'alta',
        fecha_limite: todayIso(-2),
        calificacion: 6.8
      },
      {
        id: 'tar_3',
        asignatura_id: sub1,
        bloque_id: 'blq_eda_prac',
        titulo: 'Práctica 2: Caminos mínimos con Dijkstra',
        descripcion: 'Usar cola de prioridad (min-heap) y medir tiempos sobre grafo de 50k nodos.',
        estado_kanban: 'en_progreso',
        prioridad: 'alta',
        fecha_limite: todayIso(3),
        calificacion: null
      },
      {
        id: 'tar_4',
        asignatura_id: sub2,
        bloque_id: 'blq_so_lab',
        titulo: 'Mini-Shell en C con pipes y señales',
        descripcion: 'Soportar redirección >, <, tuberías | y Ctrl+C sin matar la shell.',
        estado_kanban: 'en_revision',
        prioridad: 'alta',
        fecha_limite: todayIso(2),
        calificacion: null
      },
      {
        id: 'tar_5',
        asignatura_id: sub2,
        bloque_id: 'blq_so_lab',
        titulo: 'Productor-Consumidor con semáforos POSIX',
        descripcion: 'Buffer circular sin condiciones de carrera ni deadlocks.',
        estado_kanban: 'entregado',
        prioridad: 'media',
        fecha_limite: todayIso(-9),
        calificacion: 7.9
      },
      {
        id: 'tar_6',
        asignatura_id: sub3,
        bloque_id: 'blq_bd_sql',
        titulo: 'Normalización 3FN y triggers PL/pgSQL',
        descripcion: 'Entregar script DDL + 12 consultas JOIN y vistas materializadas.',
        estado_kanban: 'por_hacer',
        prioridad: 'media',
        fecha_limite: todayIso(5),
        calificacion: null
      },
      {
        id: 'tar_7',
        asignatura_id: sub1,
        bloque_id: 'blq_eda_fin',
        titulo: 'Examen Final EDA',
        descripcion: 'Programación dinámica, Backtracking y Grafos.',
        estado_kanban: 'por_hacer',
        prioridad: 'alta',
        fecha_limite: todayIso(18),
        calificacion: null
      }
    ],
    sesiones_asistencia: [
      { id: 'as_1', asignatura_id: sub1, fecha: todayIso(-14), tipo: 'teoria', asistio: true, nota: 'Asintótica y recurrencias' },
      { id: 'as_2', asignatura_id: sub1, fecha: todayIso(-12), tipo: 'practica', asistio: true, nota: 'Lab 1 AVL' },
      { id: 'as_3', asignatura_id: sub1, fecha: todayIso(-7), tipo: 'teoria', asistio: true, nota: 'BFS y DFS' },
      { id: 'as_4', asignatura_id: sub1, fecha: todayIso(-5), tipo: 'practica', asistio: false, nota: 'Falta justificada' },
      { id: 'as_5', asignatura_id: sub1, fecha: todayIso(-1), tipo: 'teoria', asistio: true, nota: 'Dijkstra' },

      { id: 'as_6', asignatura_id: sub2, fecha: todayIso(-10), tipo: 'teoria', asistio: true, nota: 'Planificación CPU' },
      { id: 'as_7', asignatura_id: sub2, fecha: todayIso(-8), tipo: 'practica', asistio: false, nota: '' },
      { id: 'as_8', asignatura_id: sub2, fecha: todayIso(-3), tipo: 'teoria', asistio: false, nota: '' },
      { id: 'as_9', asignatura_id: sub2, fecha: todayIso(-1), tipo: 'practica', asistio: true, nota: 'Pipes y fork()' },

      { id: 'as_10', asignatura_id: sub3, fecha: todayIso(-6), tipo: 'teoria', asistio: true, nota: 'Modelo Relacional' },
      { id: 'as_11', asignatura_id: sub3, fecha: todayIso(-2), tipo: 'practica', asistio: true, nota: 'Consultas SQL avanzadas' }
    ],
    apuntes: [
      {
        id: 'ap_1',
        asignatura_id: sub1,
        carpeta: 'Tema 3 - Grafos',
        titulo: 'Dijkstra_y_A_Estrella.md',
        contenido_md: `# Algoritmo de Dijkstra\n\nEncuentra caminos mínimos desde un nodo origen en grafos con **pesos no negativos**.\n\n## Complejidad\n- Con cola de prioridad (binary heap): \`O((V + E) log V)\`\n\n\`\`\`cpp\npriority_queue<pair<int,int>, vector<pair<int,int>>, greater<>> pq;\ndist[origen] = 0;\npq.push({0, origen});\n\nwhile (!pq.empty()) {\n    auto [d, u] = pq.top(); pq.pop();\n    if (d > dist[u]) continue;\n    for (auto [v, peso] : adj[u]) {\n        if (dist[u] + peso < dist[v]) {\n            dist[v] = dist[u] + peso;\n            pq.push({dist[v], v});\n        }\n    }\n}\n\`\`\`\n\n> Consejo de examen: si hay aristas negativas, usa **Bellman-Ford** (\`O(V · E)\`).\n`,
        updated_at: new Date().toISOString()
      },
      {
        id: 'ap_2',
        asignatura_id: sub2,
        carpeta: 'Prácticas C',
        titulo: 'Fork_y_Pipes.md',
        contenido_md: `# Procesos y Tuberías en POSIX\n\n- \`fork()\` devuelve \`0\` al proceso hijo y el \`PID\` del hijo al padre.\n- Siempre cerrar los extremos no usados del pipe para evitar bloqueos en \`EOF\`.\n\n\`\`\`c\nint fd[2];\npipe(fd);\nif (fork() == 0) {\n    close(fd[0]); // hijo solo escribe\n    dup2(fd[1], STDOUT_FILENO);\n    close(fd[1]);\n    execlp("ls", "ls", "-la", NULL);\n}\n\`\`\`\n`,
        updated_at: new Date().toISOString()
      },
      {
        id: 'ap_3',
        asignatura_id: sub3,
        carpeta: 'SQL',
        titulo: 'Chuleta_JOINs_y_Indices.md',
        contenido_md: `# Resumen rápido SQL\n\n| Operación | Qué devuelve |\n| --- | --- |\n| INNER JOIN | Solo filas con coincidencia en ambas tablas |\n| LEFT JOIN | Todas las de la izquierda + coincidencias |\n| EXPLAIN ANALYZE | Plan real de ejecución y uso de índices B-Tree |\n\n- [x] Crear índices sobre claves foráneas frecuentes\n- [ ] Revisar aislamiento \`SERIALIZABLE\` vs \`READ COMMITTED\`\n`,
        updated_at: new Date().toISOString()
      }
    ],
    sesiones_pomodoro: [
      { id: 'pom_1', asignatura_id: sub1, minutos: 50, fecha: todayIso(-2), nota: 'Implementación Dijkstra' },
      { id: 'pom_2', asignatura_id: sub2, minutos: 25, fecha: todayIso(-1), nota: 'Depurar pipes en Mini-Shell' },
      { id: 'pom_3', asignatura_id: sub3, minutos: 25, fecha: todayIso(0), nota: 'Diseño esquema 3FN' }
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

    const courses = await coursesRes.json();
    const validCourses = Array.isArray(courses) ? courses.filter(c => c && c.id && c.name) : [];

    // 2. Descargar tareas de todos los cursos activos en paralelo (ideal para Vercel serverless)
    const perCourseTasks = await Promise.all(
      validCourses.map(async (course) => {
        try {
          const assignRes = await fetch(
            `${baseUrl}/api/v1/courses/${course.id}/assignments?include[]=submission&per_page=100`,
            { headers }
          );
          if (!assignRes.ok) return [];

          const assignments = await assignRes.json();
          if (!Array.isArray(assignments)) return [];

          return assignments
            .filter(a => a && a.due_at)
            .map((a) => {
              const dueIso = a.due_at.slice(0, 10);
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
                titulo: a.name,
                descripcion: cleanDesc,
                fecha_limite: dueIso,
                curso_nombre: course.name,
                curso_codigo: course.course_code || '',
                entregado: isSubmitted,
                calificacion: normalizedScore
              };
            });
        } catch {
          return [];
        }
      })
    );

    const tasks = perCourseTasks.flat();
    return res.json({ ok: true, tasks });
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