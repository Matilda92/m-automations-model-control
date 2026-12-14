(async () => {
  const start = Date.now();

  const response = await fetch("http://127.0.0.1:11435/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "qwen3.5:9b-nod",
      messages: [{ role: "user", content: "Say hello in five words." }],
      stream: true
    })
  });

  console.log("HTTP:", response.status);
  console.log("Content-Type:", response.headers.get("content-type"));

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let chunks = 0;

  while (chunks < 5) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split("\n\n");
    buffer = events.pop();

    for (const event of events) {
      if (event.startsWith("data:")) {
        chunks++;
        console.log(`Chunk ${chunks}: ${Date.now() - start} ms`);

        if (chunks >= 5) break;
      }
    }
  }

  await reader.cancel();
  console.log("Progressive delivery test complete.");
})().catch(console.error);
