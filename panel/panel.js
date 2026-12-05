const status = document.querySelector("#status");
document.querySelector("#connect").addEventListener("click", () => {
  status.textContent = "Chrome 확장에서 Langboard 인증 화면을 엽니다. 이 카탈로그 패널은 설치 안내용이며 요소 선택은 Chrome 확장에서 진행합니다.";
});
