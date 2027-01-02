import{E as e}from"./course-Cik3ItjR.js";import{A as t}from"./index-DtOBbpYV.js";import{n,t as r}from"./ScopeLab-Ca7QUt1i.js";var i=e();function a(e){let a={h2:`h2`,li:`li`,p:`p`,strong:`strong`,table:`table`,tbody:`tbody`,td:`td`,th:`th`,thead:`thead`,tr:`tr`,ul:`ul`,...t(),...e.components},{Quiz:o,Warn:c}=a;return o||s(`Quiz`,!0),c||s(`Warn`,!0),(0,i.jsxs)(i.Fragment,{children:[(0,i.jsx)(a.p,{children:`板子第一次上电就完全正常，这种事很少发生。调试靠仪器加方法：仪器让你看见电，方法告诉你先看哪里。这一课讲四样最常用的仪器，和一套排查顺序。`}),`
`,(0,i.jsx)(a.h2,{children:`万用表`}),`
`,(0,i.jsx)(a.p,{children:`万用表把被测的量读成一个数，适合量变化慢的量；交流档也只在它标明的频率范围内读得准。几种基本测量，接法各不相同：`}),`
`,(0,i.jsxs)(a.table,{children:[(0,i.jsx)(a.thead,{children:(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.th,{children:`测什么`}),(0,i.jsx)(a.th,{children:`怎么接`}),(0,i.jsx)(a.th,{children:`记住`})]})}),(0,i.jsxs)(a.tbody,{children:[(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`电压`}),(0,i.jsx)(a.td,{children:`表笔并联在被测的两点上`}),(0,i.jsx)(a.td,{children:`不用断开电路，用得最多`})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`电流`}),(0,i.jsx)(a.td,{children:`把回路断开，表串进去`}),(0,i.jsx)(a.td,{children:`红表笔要换到电流插孔，测完马上换回来`})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`电阻、通断`}),(0,i.jsx)(a.td,{children:`表笔接在元件两端`}),(0,i.jsx)(a.td,{children:`必须先断电；通断档响了表示两点连通`})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`二极管`}),(0,i.jsx)(a.td,{children:`红表笔接阳极，黑表笔接阴极`}),(0,i.jsx)(a.td,{children:`显示正向压降，硅管约 0.5–0.7 V；反过来不通`})]})]})]}),`
`,(0,i.jsx)(n,{}),`
`,(0,i.jsx)(a.p,{children:`表不是理想的。电压档的内阻约 10 MΩ，测兆欧级的分压电路时读数会偏低；电流档有一点内阻，串进去会让电流变小一些。`}),`
`,(0,i.jsx)(c,{title:`电流档别拿去量电压`,children:(0,i.jsx)(a.p,{children:`电流档的内阻很小。红表笔还插在电流插孔上就去量电源电压，等于用表把电源短路：轻则烧掉表里的保险丝，重则烧表笔和板子。`})}),`
`,(0,i.jsx)(o,{question:`想量流过一只 LED 的电流，万用表该怎么接？`,options:[`打到电流档，两支表笔并联在 LED 两端`,`把 LED 所在的支路断开，表串在断口上`,`打到电阻档，量 LED 的阻值再算`],answer:1,explain:`电流表要串联，让被测的电流全部流过它。并在 LED 两端，电流就从表里抄了近路，LED 被短路。`,hints:[`电流档内阻很小。把它并在 LED 两端，电流会走哪边？LED 还亮得了吗？`,``,`电阻档要断电才能量，而且 LED 不是固定阻值的电阻，它的电压和电流不成正比。`]}),`
`,(0,i.jsx)(a.h2,{children:`示波器`}),`
`,(0,i.jsxs)(a.p,{children:[`万用表只给一个数，`,(0,i.jsx)(a.strong,{children:`示波器`}),`把电压随时间的变化画出来：横向是时间，纵向是电压。三组旋钮各管一件事：`]}),`
`,(0,i.jsxs)(a.table,{children:[(0,i.jsx)(a.thead,{children:(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.th,{children:`旋钮`}),(0,i.jsx)(a.th,{children:`管什么`}),(0,i.jsx)(a.th,{children:`调到什么样`})]})}),(0,i.jsxs)(a.tbody,{children:[(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:(0,i.jsx)(a.strong,{children:`时基`})}),(0,i.jsx)(a.td,{children:`横向每格代表多少时间`}),(0,i.jsx)(a.td,{children:`屏幕上有两三个周期`})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:(0,i.jsx)(a.strong,{children:`垂直档位`})}),(0,i.jsx)(a.td,{children:`纵向每格代表多少伏`}),(0,i.jsx)(a.td,{children:`波形占掉屏幕高度的一半以上`})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:(0,i.jsx)(a.strong,{children:`触发`})}),(0,i.jsx)(a.td,{children:`每一屏从信号的哪一刻开始画`}),(0,i.jsx)(a.td,{children:`触发电平落在波形的最高和最低之间`})]})]})]}),`
`,(0,i.jsx)(a.p,{children:`读数靠数格子。一个周期占 5 格、时基 200 μs/格，周期就是 1 ms，频率 1 kHz。`}),`
`,(0,i.jsx)(r,{}),`
`,(0,i.jsx)(a.p,{children:`探头和带宽也要留心：`}),`
`,(0,i.jsxs)(a.table,{children:[(0,i.jsx)(a.thead,{children:(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.th,{children:`项目`}),(0,i.jsx)(a.th,{children:`要点`})]})}),(0,i.jsxs)(a.tbody,{children:[(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`×1 和 ×10`}),(0,i.jsx)(a.td,{children:`×10 档把信号衰减到十分之一，换来 10 MΩ 的输入电阻和完整的带宽；×1 档带宽只有几兆赫。平时用 ×10`})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`接地夹线`}),(0,i.jsx)(a.td,{children:`越短越好。长长一截地线就是一只电感，会让方波边沿多出本来没有的振铃`})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`带宽`}),(0,i.jsx)(a.td,{children:`至少取信号最高频率的 3 到 5 倍`})]})]})]}),`
`,(0,i.jsxs)(c,{title:`不要用示波器直接测市电`,children:[(0,i.jsx)(a.p,{children:`探头的接地夹通过示波器的电源插头连着大地。把它夹到市电电路上，等于把那一点对地短路：炸探头、烧板子，还可能伤人。`}),(0,i.jsxs)(a.p,{children:[`也不要拔掉示波器的地线、或者给示波器套隔离变压器来「浮地」：那样机壳和所有接口都会带上市电。专业的做法是用额定电压够的高压差分探头，或者用隔离变压器给`,(0,i.jsx)(a.strong,{children:`被测设备`}),`供电，示波器自己始终接保护地。入门阶段只测隔离之后的低压侧，市电侧不要碰。`]})]}),`
`,(0,i.jsx)(o,{question:`被测信号是 0 到 3.3 V 的方波，触发电平设在 4 V，触发模式是多数示波器默认的 Auto。屏幕上会看到什么？`,options:[`稳定的方波`,`一条直线`,`波形左右乱跑，停不下来`],answer:2,explain:`信号最高只有 3.3 V，永远穿不过 4 V，等不来触发。Auto 模式等不到就自己扫，每一屏的起点都不同，波形左右乱跑；换成 Normal 模式，屏幕会停在上一次触发的画面，或者一直空着。把触发电平调到 0 到 3.3 V 之间就稳了。`,hints:[`波形要稳，触发电平得落在信号的最高和最低之间。0 到 3.3 V 的方波碰得到 4 V 吗？`,`信号还在 0 和 3.3 V 之间跳。Auto 模式等不到触发时，是停着不画，还是自己扫？`,``]}),`
`,(0,i.jsx)(a.h2,{children:`逻辑分析仪和可调电源`}),`
`,(0,i.jsxs)(a.p,{children:[(0,i.jsx)(a.strong,{children:`逻辑分析仪`}),`只分辨高低电平，但能同时录很多路、录很长时间，还能把波形直接解码成 UART 的字节、I²C 的地址和数据、SPI 的每一帧。调通信总线，它比示波器顺手。入门用便宜的 8 通道款就够。`]}),`
`,(0,i.jsxs)(a.p,{children:[(0,i.jsx)(a.strong,{children:`可调电源`}),`最有用的功能是`,(0,i.jsx)(a.strong,{children:`限流`}),`。第一次上电前先核对极性和电压，再按板子预计的电流设上限，小板子常在几十毫安：板子上有短路时，电源会自动把电压降下来，能避免大部分损坏。但它不是保险：电源和板上电容里存着的电，接反的极性、设高了的电压，照样能烧坏器件。电流不对就马上断电。`]}),`
`,(0,i.jsx)(a.h2,{children:`板子不工作，先查什么`}),`
`,(0,i.jsx)(a.p,{children:`方法比仪器重要：`}),`
`,(0,i.jsxs)(a.ul,{children:[`
`,(0,i.jsxs)(a.li,{children:[(0,i.jsx)(a.strong,{children:`先看再测`}),`：目检焊点，闻有没有焦味，找哪颗芯片在发烫（用测温枪或热像仪，别直接用手按）。`]}),`
`,(0,i.jsxs)(a.li,{children:[(0,i.jsx)(a.strong,{children:`先电源后信号`}),`：电源不对，后面的现象都不可信。`]}),`
`,(0,i.jsxs)(a.li,{children:[(0,i.jsx)(a.strong,{children:`分块隔离，对半排查`}),`：从信号链的中间量起，正常就往后查，不正常就往前查。`]}),`
`,(0,i.jsxs)(a.li,{children:[(0,i.jsx)(a.strong,{children:`对照手册`}),`：把量到的波形和手册里的典型波形放在一起比。`]}),`
`]}),`
`,(0,i.jsxs)(a.table,{children:[(0,i.jsx)(a.thead,{children:(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.th,{children:`顺序`}),(0,i.jsx)(a.th,{children:`查什么`}),(0,i.jsx)(a.th,{children:`不对时的常见原因`})]})}),(0,i.jsxs)(a.tbody,{children:[(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`1`}),(0,i.jsx)(a.td,{children:`各路电源电压`}),(0,i.jsx)(a.td,{children:`稳压器没输出，或者被负载拉低`})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`2`}),(0,i.jsx)(a.td,{children:`总电流`}),(0,i.jsx)(a.td,{children:`偏大是短路或元件焊反，为零是根本没供上电`})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`3`}),(0,i.jsx)(a.td,{children:`复位脚`}),(0,i.jsx)(a.td,{children:`一直被拉低，芯片始终在复位`})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`4`}),(0,i.jsx)(a.td,{children:`时钟`}),(0,i.jsx)(a.td,{children:`晶振没起振`})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`5`}),(0,i.jsx)(a.td,{children:`下载口`}),(0,i.jsx)(a.td,{children:`线序接错，启动模式脚的电平不对`})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`6`}),(0,i.jsx)(a.td,{children:`焊接`}),(0,i.jsx)(a.td,{children:`虚焊、连锡，QFN 底下尤其多`})]})]})]}),`
`,(0,i.jsx)(a.h2,{children:`小结`}),`
`,(0,i.jsxs)(a.ul,{children:[`
`,(0,i.jsx)(a.li,{children:`万用表：电压并联着测，电流串联着测，电阻和通断必须断电测。`}),`
`,(0,i.jsx)(a.li,{children:`示波器三件事：时基、垂直档位、触发；触发电平要落在信号的范围以内，波形才稳。`}),`
`,(0,i.jsx)(a.li,{children:`探头用 ×10 档，接地夹线要短；不要直接测市电。`}),`
`,(0,i.jsx)(a.li,{children:`调通信用逻辑分析仪；第一次上电用限流电源，电流不对马上断电。`}),`
`,(0,i.jsx)(a.li,{children:`排查顺序：电源电压 → 电流 → 复位 → 时钟 → 下载口 → 焊接。`}),`
`]})]})}function o(e={}){let{wrapper:n}={...t(),...e.components};return n?(0,i.jsx)(n,{...e,children:(0,i.jsx)(a,{...e})}):a(e)}function s(e,t){throw Error(`Expected `+(t?`component`:`object`)+" `"+e+"` to be defined: you likely forgot to import, pass, or provide it.")}export{o as default};