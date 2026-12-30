# F16 목업 자원

## 숫자 슬라이더 사용

[동작](number-slider.js)과 [스타일](number-slider.css)을 불러온 뒤 범위 입력과 초기화 버튼을 한 묶음으로 둔다. 아래는 5% 단위로 휠을 조절하는 예다.

```html
<rg-number-slider unit="%" wheel-step="5">
  <label for="scale">배율</label>
  <input id="scale" type="range" min="10" max="200" value="80">
  <button type="button" aria-label="기본 배율로 복원"></button>
</rg-number-slider>
```

호출부는 `update({min, max, value, preferred})`로 표시값과 선택값을 전달한다. 공간이 부족하면 실제 값은 `value`에, 나중에 복원할 값은 `preferred`에 둔다. 화면 갱신으로 사용자 입력 이벤트가 생기지 않는다.

`slider-value` 이벤트의 `detail`에서 `phase`와 `value`를 읽는다. `preview`는 드래그 중 미리보기, `commit`은 사용자 확정, `cancel`은 미리보기 취소다. 초기화 버튼은 `commit`과 `null`을 보낸다. 실제 저장은 [F16 호출부](pane-width.js)가 담당한다. 문서 폭에서는 휠 한 단계가 10px이다.

## Blue Topaz

[Blue Topaz 2026120101.0.2](https://github.com/PKM-er/Blue-Topaz_Obsidian-css/tree/25e98ad6eba1bf5c956898a09ef6fc9a4df48c56)의 [theme.css](https://github.com/PKM-er/Blue-Topaz_Obsidian-css/blob/25e98ad6eba1bf5c956898a09ef6fc9a4df48c56/theme.css)를 [blue-topaz.min.js](blue-topaz.min.js)에 UTF-8 문자열로 보관한다. 로컬 HTML을 직접 열어도 서버 없이 원문을 읽는다. 배포본 CSS의 Git blob ID는 `baa931109d16925911652027550e01372a16bf9e`이다. 문자열을 UTF-8로 인코딩하면 원본 파일과 바이트 단위로 일치한다.

[테마 로더](document-themes.js)가 내장 CSS와 사용자가 선택한 CSS를 같은 방식으로 읽는다. 적용 범위와 예외는 [세부 문서 테마](../../F16.md#세부-문서-테마)에서 확인할 수 있다.

Partial style(s) is(are) sourced or adapted from Blue Topaz (https://github.com/PKM-er/Blue-Topaz_Obsidian-css), and I would like to express my appreciation to WhyI (https://github.com/whyt-byte) and pkmer.cn (https://pkmer.cn).

MIT License

Copyright (c) 2020 whyt-byte

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
