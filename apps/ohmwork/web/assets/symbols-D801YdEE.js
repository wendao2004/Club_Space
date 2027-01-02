import{E as e}from"./course-Cik3ItjR.js";import{A as t}from"./index-DtOBbpYV.js";import{i as n,n as r,r as i,t as a}from"./PowerGroundFigure-Ci7WwX3g.js";var o=e();function s(e){let s={a:`a`,h2:`h2`,li:`li`,p:`p`,strong:`strong`,table:`table`,tbody:`tbody`,td:`td`,th:`th`,thead:`thead`,tr:`tr`,ul:`ul`,...t(),...e.components},{Figure:c,Quiz:u,Warn:d}=s;return c||l(`Figure`,!0),u||l(`Quiz`,!0),d||l(`Warn`,!0),(0,o.jsxs)(o.Fragment,{children:[(0,o.jsx)(s.p,{children:`前面每一课都在用原理图，但每次只看三五个元件。真实产品的原理图上有几十上百个元件，还夹着大量缩写和记号。这一章教你把一张陌生的原理图拆开读懂。先从最基本的认起：符号、位号和数值。`}),`
`,(0,o.jsx)(s.h2,{children:`符号画的是功能，不是外形`}),`
`,(0,o.jsx)(s.p,{children:`一只米粒大的贴片电阻、一只带引线的插件电阻、一块手指粗的水泥电阻，在原理图上是同一个符号。原理图只回答两件事：这是什么器件，它接在哪里。长什么样、多大、用什么封装，交给 PCB 和物料清单去管。`}),`
`,(0,o.jsxs)(s.p,{children:[`每个符号旁边一般有两行字：`,(0,o.jsx)(s.strong,{children:`位号`}),`（R1）说明它是哪一只，`,(0,o.jsx)(s.strong,{children:`数值`}),`（10k）说明它是多大。所有符号的样子可以随时去`,(0,o.jsx)(s.a,{href:`/symbols`,children:`符号速查`}),`页翻。`]}),`
`,(0,o.jsx)(s.h2,{children:`先认一遍`}),`
`,(0,o.jsx)(n,{}),`
`,(0,o.jsx)(s.p,{children:`容易混的几组靠细节区分：二极管看竖线的形状（直线、折角、S 形、外加箭头），三极管和 MOSFET 看基极是一根粗线还是隔着一道缝的栅极，NPN 和 PNP 看箭头朝外还是朝里。`}),`
`,(0,o.jsx)(s.h2,{children:`位号：一个字母说明是什么`}),`
`,(0,o.jsxs)(s.table,{children:[(0,o.jsx)(s.thead,{children:(0,o.jsxs)(s.tr,{children:[(0,o.jsx)(s.th,{children:`字母`}),(0,o.jsx)(s.th,{children:`器件`}),(0,o.jsx)(s.th,{children:`例子`})]})}),(0,o.jsxs)(s.tbody,{children:[(0,o.jsxs)(s.tr,{children:[(0,o.jsx)(s.td,{children:`R`}),(0,o.jsx)(s.td,{children:`电阻`}),(0,o.jsx)(s.td,{children:`R1 10k`})]}),(0,o.jsxs)(s.tr,{children:[(0,o.jsx)(s.td,{children:`C`}),(0,o.jsx)(s.td,{children:`电容`}),(0,o.jsx)(s.td,{children:`C3 100n`})]}),(0,o.jsxs)(s.tr,{children:[(0,o.jsx)(s.td,{children:`L`}),(0,o.jsx)(s.td,{children:`电感`}),(0,o.jsx)(s.td,{children:`L1 4.7 μH`})]}),(0,o.jsxs)(s.tr,{children:[(0,o.jsx)(s.td,{children:`D`}),(0,o.jsx)(s.td,{children:`二极管、LED`}),(0,o.jsx)(s.td,{children:`D1 SS34`})]}),(0,o.jsxs)(s.tr,{children:[(0,o.jsx)(s.td,{children:`Q`}),(0,o.jsx)(s.td,{children:`三极管、MOSFET`}),(0,o.jsx)(s.td,{children:`Q1 S8050`})]}),(0,o.jsxs)(s.tr,{children:[(0,o.jsx)(s.td,{children:`U`}),(0,o.jsx)(s.td,{children:`集成电路`}),(0,o.jsx)(s.td,{children:`U1 STM32F103`})]}),(0,o.jsxs)(s.tr,{children:[(0,o.jsx)(s.td,{children:`J、P`}),(0,o.jsx)(s.td,{children:`连接器、排针`}),(0,o.jsx)(s.td,{children:`J1 USB`})]}),(0,o.jsxs)(s.tr,{children:[(0,o.jsx)(s.td,{children:`SW`}),(0,o.jsx)(s.td,{children:`开关、按键`}),(0,o.jsx)(s.td,{children:`SW1`})]}),(0,o.jsxs)(s.tr,{children:[(0,o.jsx)(s.td,{children:`Y`}),(0,o.jsx)(s.td,{children:`晶振`}),(0,o.jsx)(s.td,{children:`Y1 8 MHz`})]}),(0,o.jsxs)(s.tr,{children:[(0,o.jsx)(s.td,{children:`F`}),(0,o.jsx)(s.td,{children:`保险丝`}),(0,o.jsx)(s.td,{children:`F1 500 mA`})]}),(0,o.jsxs)(s.tr,{children:[(0,o.jsx)(s.td,{children:`TP`}),(0,o.jsx)(s.td,{children:`测试点`}),(0,o.jsx)(s.td,{children:`TP1`})]}),(0,o.jsxs)(s.tr,{children:[(0,o.jsx)(s.td,{children:`BT`}),(0,o.jsx)(s.td,{children:`电池`}),(0,o.jsx)(s.td,{children:`BT1 CR2032`})]}),(0,o.jsxs)(s.tr,{children:[(0,o.jsx)(s.td,{children:`K`}),(0,o.jsx)(s.td,{children:`继电器`}),(0,o.jsx)(s.td,{children:`K1`})]})]})]}),`
`,(0,o.jsx)(s.p,{children:`字母后面的数字是同类器件的编号。物料清单（BOM）和 PCB 上的丝印都用同一个位号，在三者之间对照全靠它。个别字母各家习惯不同，比如晶振也有人写 X，磁珠常写 FB。`}),`
`,(0,o.jsx)(s.h2,{children:`数值的写法`}),`
`,(0,o.jsx)(s.p,{children:`原理图上的数值经常省掉单位，还会把小数点换成字母：`}),`
`,(0,o.jsxs)(s.table,{children:[(0,o.jsx)(s.thead,{children:(0,o.jsxs)(s.tr,{children:[(0,o.jsx)(s.th,{children:`写法`}),(0,o.jsx)(s.th,{children:`意思`}),(0,o.jsx)(s.th,{children:`说明`})]})}),(0,o.jsxs)(s.tbody,{children:[(0,o.jsxs)(s.tr,{children:[(0,o.jsx)(s.td,{children:`4k7`}),(0,o.jsx)(s.td,{children:`4.7 kΩ`}),(0,o.jsx)(s.td,{children:`前缀字母占小数点的位置，图纸印糊了也不会把 4.7k 看成 47k`})]}),(0,o.jsxs)(s.tr,{children:[(0,o.jsx)(s.td,{children:`2R2`}),(0,o.jsx)(s.td,{children:`2.2 Ω`}),(0,o.jsx)(s.td,{children:`R 当小数点用`})]}),(0,o.jsxs)(s.tr,{children:[(0,o.jsx)(s.td,{children:`0R`}),(0,o.jsx)(s.td,{children:`0 Ω`}),(0,o.jsx)(s.td,{children:`零欧电阻，当跳线或预留的选择开关用`})]}),(0,o.jsxs)(s.tr,{children:[(0,o.jsx)(s.td,{children:`100n`}),(0,o.jsx)(s.td,{children:`100 nF`}),(0,o.jsx)(s.td,{children:`电容省掉 F`})]}),(0,o.jsxs)(s.tr,{children:[(0,o.jsx)(s.td,{children:`10u/16V`}),(0,o.jsx)(s.td,{children:`10 μF，耐压 16 V`}),(0,o.jsx)(s.td,{children:`需要时把耐压、精度写在后面`})]}),(0,o.jsxs)(s.tr,{children:[(0,o.jsx)(s.td,{children:`NC、DNP（写在数值栏）`}),(0,o.jsx)(s.td,{children:`不焊`}),(0,o.jsx)(s.td,{children:`预留位置，生产时空着。NC 写在别处另有意思：芯片引脚上是不连接，继电器触点上是常闭`})]})]})]}),`
`,(0,o.jsx)(u,{question:`原理图上一只电阻标着 2K2，它的阻值是？`,options:[`22 Ω`,`2.2 kΩ`,`22 kΩ`],answer:1,explain:`K 占的是小数点的位置：2K2 = 2.2 kΩ。同理 4R7 = 4.7 Ω，1M5 = 1.5 MΩ。`,hints:[`这里的 K 是千的意思，不能直接丢掉。再想想它为什么夹在两个数字中间。`,``,`把 K 当成写在末尾的单位了。它夹在两个 2 中间，占的是哪个符号的位置？`]}),`
`,(0,o.jsx)(s.h2,{children:`极性和 1 号引脚`}),`
`,(0,o.jsx)(s.p,{children:`有极性的器件接反就不工作，有的还会损坏。原理图上这样标：`}),`
`,(0,o.jsxs)(s.ul,{children:[`
`,(0,o.jsxs)(s.li,{children:[(0,o.jsx)(s.strong,{children:`电解电容`}),`：「+」号一侧接高电位。`]}),`
`,(0,o.jsxs)(s.li,{children:[(0,o.jsx)(s.strong,{children:`二极管、LED`}),`：三角形指向的竖线一端是负极，对应实物丝印上的那道杠。`]}),`
`,(0,o.jsxs)(s.li,{children:[(0,o.jsx)(s.strong,{children:`电池`}),`：长线是正极。`]}),`
`,(0,o.jsxs)(s.li,{children:[(0,o.jsx)(s.strong,{children:`芯片`}),`：原理图上的引脚按功能排列，跟实物的位置无关，引脚旁的小数字才是引脚号。实物上用圆点或缺口标出 1 号脚。`]}),`
`]}),`
`,(0,o.jsx)(s.p,{children:`符号的引脚号和封装的焊盘号必须一一对上。这一步出错，原理图看着全对，板子却是错的。`}),`
`,(0,o.jsx)(s.h2,{children:`国标和美标`}),`
`,(0,o.jsx)(s.p,{children:`同一个器件，不同标准画法不同。最常碰到的是电阻：`}),`
`,(0,o.jsx)(c,{caption:`同一只电阻的两种画法，意思完全一样`,children:(0,o.jsx)(i,{})}),`
`,(0,o.jsxs)(s.table,{children:[(0,o.jsx)(s.thead,{children:(0,o.jsxs)(s.tr,{children:[(0,o.jsx)(s.th,{children:`器件`}),(0,o.jsx)(s.th,{children:`美标（ANSI）`}),(0,o.jsx)(s.th,{children:`国标、IEC`})]})}),(0,o.jsxs)(s.tbody,{children:[(0,o.jsxs)(s.tr,{children:[(0,o.jsx)(s.td,{children:`电阻`}),(0,o.jsx)(s.td,{children:`折线`}),(0,o.jsx)(s.td,{children:`空心矩形`})]}),(0,o.jsxs)(s.tr,{children:[(0,o.jsx)(s.td,{children:`电解电容`}),(0,o.jsx)(s.td,{children:`一块直板加一块弯板`}),(0,o.jsx)(s.td,{children:`两块板，标「+」`})]}),(0,o.jsxs)(s.tr,{children:[(0,o.jsx)(s.td,{children:`逻辑门`}),(0,o.jsx)(s.td,{children:`与门、或门各有特定外形`}),(0,o.jsx)(s.td,{children:`统一画矩形，里面写 & 或 ≥1`})]})]})]}),`
`,(0,o.jsx)(s.p,{children:`国内教材和国标图纸用矩形，芯片厂的参考设计和开源硬件多用折线，两种都要认得。本站一律画折线。`}),`
`,(0,o.jsx)(s.h2,{children:`同一个器件，几种画法`}),`
`,(0,o.jsx)(c,{caption:`MOSFET 画不画体二极管；一颗双运放拆成两个单元`,children:(0,o.jsx)(r,{})}),`
`,(0,o.jsxs)(s.ul,{children:[`
`,(0,o.jsxs)(s.li,{children:[(0,o.jsx)(s.strong,{children:`MOSFET`}),` 的简化画法省掉了体二极管，完整画法把它画出来。体二极管在功率 MOSFET 里总是存在，画不画都在。`]}),`
`,(0,o.jsxs)(s.li,{children:[(0,o.jsx)(s.strong,{children:`多单元器件`}),`：一颗 LM358 里有两个运放，原理图上常拆成 U1A、U1B 分开画在用到的地方，电源脚有时再单独画成一个单元。它们在板上是同一颗芯片。`]}),`
`,(0,o.jsxs)(s.li,{children:[(0,o.jsx)(s.strong,{children:`大芯片`}),`按功能拆成几块：电源一块、GPIO 一块、调试接口一块。`]}),`
`]}),`
`,(0,o.jsx)(u,{question:`原理图上有 U3A 和 U3B 两个运放符号，板上要焊几颗芯片？`,options:[`一颗`,`两颗`,`三颗，还有一个电源单元`],answer:0,explain:`位号相同（U3），后面的字母只是同一颗芯片里的第几个单元。`,hints:[``,`一个符号不一定是一颗芯片。比一比 U3A 和 U3B 的位号，字母前面那部分一样吗？`,`电源单元只是把电源脚单独画出来，不是另一颗器件。再看看这些单元位号里的数字。`]}),`
`,(0,o.jsx)(s.h2,{children:`电源和地的符号`}),`
`,(0,o.jsx)(c,{caption:`电源符号和几种地`,children:(0,o.jsx)(a,{})}),`
`,(0,o.jsxs)(s.p,{children:[(0,o.jsx)(s.strong,{children:`电源符号`}),`是一小段横线加名字（3V3、5V、VCC、VBAT）。名字相同的电源符号全部连在一起，不必画线。地也一样：所有 GND 是同一个网络。`]}),`
`,(0,o.jsxs)(s.p,{children:[`有的板子把地分开命名：`,(0,o.jsx)(s.strong,{children:`AGND`}),`（模拟地）给 ADC 和传感器，`,(0,o.jsx)(s.strong,{children:`PGND`}),`（功率地）给大电流回路。名字不同就是不同的网络，通常只在一点用 0 Ω 电阻或磁珠连起来。`,(0,o.jsx)(s.strong,{children:`机壳地`}),`接金属外壳和屏蔽层。`]}),`
`,(0,o.jsx)(d,{title:`名字差一个字也不连`,children:(0,o.jsx)(s.p,{children:`3V3 和 3.3V、GND 和 Gnd，在 EDA 软件里是两个网络。画图时名字要统一，读图时看到两种写法要留心：它们可能本来就没连上。`})}),`
`,(0,o.jsx)(s.h2,{children:`小结`}),`
`,(0,o.jsxs)(s.ul,{children:[`
`,(0,o.jsx)(s.li,{children:`符号表示功能和连接，不表示外形和位置。`}),`
`,(0,o.jsx)(s.li,{children:`位号的字母说明器件种类（R、C、L、D、Q、U、J、SW、Y、F、TP、BT、K），原理图、BOM、PCB 靠位号对应。`}),`
`,(0,o.jsx)(s.li,{children:`4k7、2R2、100n：前缀字母或 R 当小数点；0R 是零欧电阻；数值栏写 NC、DNP 是不焊，引脚上的 NC 则是不连接。`}),`
`,(0,o.jsx)(s.li,{children:`电阻有美标折线和国标矩形两种画法；MOSFET 可能省略体二极管；多单元器件拆成 U1A、U1B。`}),`
`,(0,o.jsx)(s.li,{children:`同名的电源符号、地符号都连在一起；名字不同就不连。`}),`
`]})]})}function c(e={}){let{wrapper:n}={...t(),...e.components};return n?(0,o.jsx)(n,{...e,children:(0,o.jsx)(s,{...e})}):s(e)}function l(e,t){throw Error(`Expected `+(t?`component`:`object`)+" `"+e+"` to be defined: you likely forgot to import, pass, or provide it.")}export{c as default};