# TutoIA V2 · Fase 5.3B · Transcripción de la respuesta oral

Base de referencia en GitHub `feat/tutoia-v2` en `0717551`. La fase permite al estudiante revisar lo que se entendió de su respuesta antes de avanzar.

## Experiencia del estudiante

1. Al terminar la grabación, el estudiante puede escucharla y decidir si desea transcribirla. La captura permanece local hasta que pulsa **Transcribir respuesta**. La pantalla explica que Gemini recibirá el audio y términos técnicos del proyecto.
2. La interfaz impide un segundo envío mientras espera. Si el servicio falla, conserva el audio y permite reintentar. **Dejar de esperar** cancela la espera local e ignora resultados tardíos. El proveedor podría completar una solicitud ya recibida y un reintento podría consumir otra solicitud.
3. El estudiante puede comparar el texto con la grabación. Repetir la pregunta conserva ambos. Descartar la respuesta o volver a grabar elimina el resultado anterior.

## Contrato y límites

- `POST /api/v2/aura/sessions/{session_id}/transcriptions` recibe `audio`, `question_index` (0 a 2) e `is_follow_up` mediante multipart. Devuelve los datos de identificación de la pregunta y `transcript`, con `Cache-Control: no-store`.
- El servidor comprueba la versión de la sesión, su estado, el índice y si se trata de una repregunta. Acepta `AURA_SPEAKING` y `LISTENING_STUDENT` porque la reproducción y la captura actuales ocurren en el navegador.
- Se comprueban el límite configurado en `DEFENSE_MAX_AUDIO_MB`, el tipo declarado y la firma básica de WebM, Ogg o WAV. El servidor no decodifica íntegramente el contenedor. Se aplica el limitador de V2 con una clave separada para transcripción.
- Se reutilizan el adaptador de Gemini y el vocabulario de la sesión. El caso de uso no guarda la grabación ni el texto en la base de datos. No registra un turno, califica ni cambia la pregunta. Sin nuevas dependencias ni cambios en las rutas de V0/V1.

## Verificación local

| Prueba | Resultado |
| --- | --- |
| Backend completo con pytest | 167 aprobadas, incluidas 10 nuevas. Tres advertencias de obsolescencia |
| Frontend con npm run test:v2 | 8 bloques aprobados |
| TypeScript y compilación de producción | Aprobados |
| Chromium con audio sintético y proveedor simulado | 5 escenarios aprobados. Escritorio, móvil, reintento, descarte y cancelación |

En Chromium se usó MediaRecorder para producir WebM y se comprobó el envío al servidor local. Se verificaron el doble clic, la conservación del texto al repetir la pregunta y los resultados tardíos. Una prueba del adaptador con cliente simulado comprobó el audio y el vocabulario enviados al modelo.

Queda pendiente probar con un micrófono físico y Gemini real para medir precisión y latencia. Las pruebas automatizadas no consumieron cuota de Gemini.
