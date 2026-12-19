# SFF STUDIO

SFF PC 사진과 사양을 공유하기 위한 브라우저 도구입니다.

- [자짤 제작기](card.html) — PC 사진, 사양, 제조사 로고를 편집하고 PNG로 저장합니다.
- [워터마크 제작기](watermark/) — SFF 갤러리 워터마크를 사진에 입힙니다.
- [Rate My SFF](rate-my-sff/) — 사진 한 장에서 디자인 점수를 1~10점으로 예측합니다.

사진과 로고는 브라우저에서 처리됩니다. Rate My SFF는 첫 평가 때 ONNX Runtime Web과 약 100 MB의 SigLIP 모델을 불러옵니다. 공개 빌드 사진 34장(26개 빌드)에 매긴 형태·비례, 색상·소재의 조화, 독창성 점수의 평균으로 학습한 회귀 가중치가 `rate-my-sff/head.json`에 있습니다. 케이스 계열을 분리한 내부 검증에서 평균 절대오차는 0.60점이었습니다. 웹 폰트는 Google Fonts에서 불러옵니다.

## 실행 및 배포

정적 파일 서버로 이 폴더를 제공하면 됩니다. GitHub Pages는 Settings → Pages에서 main 브랜치의 /(root)를 배포 대상으로 선택합니다.

## 라이선스

HTML, CSS, JavaScript 소스 코드와 문서는 [MIT](LICENSE)로 제공합니다. 제3자 제조사 로고와 기본 PC 이미지에는 MIT 라이선스가 적용되지 않습니다. [자산별 권리 고지](THIRD_PARTY_NOTICES.md)를 확인하세요.
