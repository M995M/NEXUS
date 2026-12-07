// Original synthetic test files; no game content.
export const DEMO_PACKAGE = {
  "id": "nexus-demo",
  "title": "NEXUS download test",
  "edition": "Synthetic test files",
  "license": "Original test data / freely distributable",
  "parts": [
    {
      "filename": "nexus-example.txt",
      "size": 51,
      "checksum": "21ea5b6727e797ffbf9cd53b10e2d9958be96a9ae0f4520a53ed09267573719c"
    },
    {
      "filename": "nexus-example.bin",
      "size": 1048576,
      "checksum": "35f5c0dd6a89beb566e00f5d3fcfe56f34945b98499c8f8720a90864da7f3967"
    }
  ],
  "mirrors": [
    {
      "id": "local-a",
      "label": "Local test A",
      "urls": [
        "http://127.0.0.1:8766/a/nexus-example.txt",
        "http://127.0.0.1:8766/a/nexus-example.bin"
      ]
    },
    {
      "id": "local-b",
      "label": "Local test B",
      "urls": [
        "http://127.0.0.1:8766/b/nexus-example.txt",
        "http://127.0.0.1:8766/b/nexus-example.bin"
      ]
    }
  ]
};
