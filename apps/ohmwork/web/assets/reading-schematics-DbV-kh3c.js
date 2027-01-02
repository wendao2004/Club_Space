import{E as e}from"./course-Cik3ItjR.js";import{A as t}from"./index-DtOBbpYV.js";import{n,t as r}from"./SchematicWalkLab-CTwliovW.js";var i=e();function a(e){let a={h2:`h2`,li:`li`,p:`p`,strong:`strong`,table:`table`,tbody:`tbody`,td:`td`,th:`th`,thead:`thead`,tr:`tr`,ul:`ul`,...t(),...e.components},{Figure:o,Quiz:c,Tip:l}=a;return o||s(`Figure`,!0),c||s(`Quiz`,!0),l||s(`Tip`,!0),(0,i.jsxs)(i.Fragment,{children:[(0,i.jsx)(a.p,{children:`认得每个符号，还不等于读得懂一张图。一块单片机板子有几十个元件，从左上角一个个看下去很快就迷路。这一课讲两件事：图上的记号是什么意思，按什么顺序读。`}),`
`,(0,i.jsx)(a.h2,{children:`原理图只画连接关系`}),`
`,(0,i.jsx)(a.p,{children:`原理图表达的是「谁和谁相连」，不表达元件在板子上的位置。图上挨着的两个元件，板子上可能隔着十厘米；一根线画得多长、拐几个弯，也没有任何意义。`}),`
`,(0,i.jsx)(a.p,{children:`所以画图的人按功能分块、按信号流向排列，怎么好读怎么摆。读图时别去想「它在板子哪里」，只看它连到哪里。`}),`
`,(0,i.jsx)(a.h2,{children:`网络标号：不画线也相连`}),`
`,(0,i.jsxs)(a.p,{children:[`电气上连在一起的所有点合起来叫一个`,(0,i.jsx)(a.strong,{children:`网络`}),`（net），每个网络有一个名字。`,(0,i.jsx)(a.strong,{children:`网络标号`}),`就是贴在线上的这个名字：名字相同的标号属于同一个网络，即使中间一根线都没画。`]}),`
`,(0,i.jsx)(o,{caption:`上下两种画法，电气上完全一样`,children:(0,i.jsx)(n,{})}),`
`,(0,i.jsx)(a.p,{children:`隔得远的信号用标号连，图面就不会被长线和交叉线挤满。上一课的电源符号和地符号，其实就是特殊的网络标号。`}),`
`,(0,i.jsx)(a.p,{children:`原理图上常见的记号：`}),`
`,(0,i.jsxs)(a.table,{children:[(0,i.jsx)(a.thead,{children:(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.th,{children:`记号`}),(0,i.jsx)(a.th,{children:`意思`})]})}),(0,i.jsxs)(a.tbody,{children:[(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`同名的网络标号`}),(0,i.jsx)(a.td,{children:`相连`})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`同名的电源符号、地符号`}),(0,i.jsx)(a.td,{children:`全部相连`})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`交叉的两根线，交点有圆点`}),(0,i.jsx)(a.td,{children:`相连`})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`交叉的两根线，没有圆点`}),(0,i.jsx)(a.td,{children:`不相连，只是跨过去`})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`引脚末端画一个叉`}),(0,i.jsx)(a.td,{children:`NC（no connect），故意不接`})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`TP 加一个小圆圈`}),(0,i.jsx)(a.td,{children:`测试点：板上留一块焊盘，给万用表、示波器探头用`})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`一根粗线，分支上各有标号`}),(0,i.jsx)(a.td,{children:`总线：一组同类信号，如 D0–D7`})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`带箭头的标号，旁边写页码`}),(0,i.jsx)(a.td,{children:`跨页连接：信号接到另一页图纸`})]})]})]}),`
`,(0,i.jsx)(a.p,{children:`多页的原理图里，只在本页有效的局部标号不会跨页，要跨页得用全局标号或端口。各家 EDA 软件的规则略有不同，读图时留意标号的形状。`}),`
`,(0,i.jsx)(l,{title:`好图纸不画十字连接`,children:(0,i.jsx)(a.p,{children:`四根线交在一点、再点一个圆点，印糊了就分不清连没连。规范的画法是把相连的线错开成两个 T 形，各点一个圆点；十字交叉只用来表示「不相连」。`})}),`
`,(0,i.jsx)(c,{question:`两根线十字交叉，交点上没有圆点。它们相连吗？`,options:[`相连`,`看线的颜色`,`不相连`],answer:2,explain:`没有圆点的交叉只是一根线从另一根上面跨过去。交叉处要相连，就一定要点圆点，规范的图纸还会把它错开成两个 T 形。`,hints:[`交叉处要表示相连，图上得多画一样记号。这个交点上有吗？`,`线的颜色只是软件的显示风格，没有电气含义。判断连没连，看交点上的记号。`,``]}),`
`,(0,i.jsx)(a.h2,{children:`按功能块读`}),`
`,(0,i.jsx)(a.p,{children:`拿到一张图，按这个顺序过一遍：`}),`
`,(0,i.jsxs)(a.table,{children:[(0,i.jsx)(a.thead,{children:(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.th,{children:`顺序`}),(0,i.jsx)(a.th,{children:`找什么`}),(0,i.jsx)(a.th,{children:`为什么`})]})}),(0,i.jsxs)(a.tbody,{children:[(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`1`}),(0,i.jsx)(a.td,{children:`电源从哪进来，变成了几路电压`}),(0,i.jsx)(a.td,{children:`每个芯片在什么电压下工作，全看这里`})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`2`}),(0,i.jsx)(a.td,{children:`地`}),(0,i.jsx)(a.td,{children:`确认每个芯片和接口都接了地`})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`3`}),(0,i.jsx)(a.td,{children:`主芯片`}),(0,i.jsx)(a.td,{children:`全图的中心，其他部分都围着它`})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`4`}),(0,i.jsx)(a.td,{children:`输入`}),(0,i.jsx)(a.td,{children:`按键、传感器、ADC：信号从哪里进来`})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`5`}),(0,i.jsx)(a.td,{children:`输出`}),(0,i.jsx)(a.td,{children:`LED、继电器、电机：芯片控制什么`})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`6`}),(0,i.jsx)(a.td,{children:`通信`}),(0,i.jsx)(a.td,{children:`I²C、SPI、UART：芯片和谁说话`})]})]})]}),`
`,(0,i.jsx)(a.p,{children:`下面是一块完整的小板子：USB 供电，AMS1117-3.3 稳压，单片机读一个按键、点一颗 LED，再通过 I²C 读一颗温湿度传感器。`}),`
`,(0,i.jsx)(r,{}),`
`,(0,i.jsx)(a.p,{children:`一步步走下来，这张图就变成了五六个认识的小块。每一块单独看都很简单，前面的课里都讲过。选「SDA」再看一遍：单片机和传感器之间一根线都没画，它们靠两个同名标号连在一起。`}),`
`,(0,i.jsx)(c,{question:`在上面的图里，单片机的 PC1 和传感器 U3 的 SDA 脚之间没有画线。它们相连吗？`,options:[`不相连，图上没画线`,`相连，两边挂着同名的 SDA 标号`,`要看 PCB 才知道`],answer:1,explain:`同名网络标号就是相连。引脚名（PC1）说明是芯片的哪个脚，网络名（SDA）说明这根线是干什么的。`,hints:[`原理图上相连不一定要画线。回想网络标号那一节：名字相同的标号意味着什么？`,``,`连接关系由原理图决定，PCB 是照着它布线的。在图上找找这两个脚各挂着什么名字。`]}),`
`,(0,i.jsx)(a.h2,{children:`画图的习惯`}),`
`,(0,i.jsx)(a.p,{children:`大部分原理图遵守同样的习惯：`}),`
`,(0,i.jsxs)(a.ul,{children:[`
`,(0,i.jsxs)(a.li,{children:[(0,i.jsx)(a.strong,{children:`信号左进右出`}),`：输入接口在左，输出在右，电路从左往右处理信号。`]}),`
`,(0,i.jsxs)(a.li,{children:[(0,i.jsx)(a.strong,{children:`电源在上，地在下`}),`：电压高的画在上面，地符号朝下。`]}),`
`,(0,i.jsxs)(a.li,{children:[(0,i.jsx)(a.strong,{children:`一个功能一块`}),`：电源、单片机、接口各占一块，常用虚线框起来写上标题。`]}),`
`,(0,i.jsxs)(a.li,{children:[(0,i.jsx)(a.strong,{children:`芯片旁的小电容`}),`几乎都是去耦电容，100 nF 居多。`]}),`
`,(0,i.jsxs)(a.li,{children:[(0,i.jsx)(a.strong,{children:`引脚名和网络名不同`}),`：PC1 是芯片的引脚名，SDA 是这根线的网络名。`]}),`
`]}),`
`,(0,i.jsx)(a.h2,{children:`对照 BOM 和 PCB`}),`
`,(0,i.jsx)(a.p,{children:`原理图、BOM、PCB 三者靠位号对应。原理图上看到 R3，在 BOM 里查到它是 10 kΩ、0603 封装，在 PCB 丝印上找到印着 R3 的那个位置。`}),`
`,(0,i.jsxs)(a.p,{children:[`KiCad、立创 EDA 都支持`,(0,i.jsx)(a.strong,{children:`交叉探测`}),`：在原理图里点一个元件，PCB 上同一个元件跟着高亮，调试时靠它从图纸找到板上的位置。标着 NC 或 DNP 的元件，板上空着是正常的。`]}),`
`,(0,i.jsx)(a.h2,{children:`读开源硬件`}),`
`,(0,i.jsx)(a.p,{children:`练读图最好的材料是公开的开发板原理图：Arduino Uno、树莓派 Pico、ESP32-DevKitC 都能在官网下载到。`}),`
`,(0,i.jsxs)(a.ul,{children:[`
`,(0,i.jsx)(a.li,{children:`先看首页的框图或目录，弄清分了几页、每页管什么。`}),`
`,(0,i.jsx)(a.li,{children:`带着问题读：它怎么供电？程序怎么下载进去？哪些引脚引出来了？`}),`
`,(0,i.jsx)(a.li,{children:`对照主芯片数据手册里的典型应用电路。开发板的大部分外围电路都是从那里照搬的。`}),`
`]}),`
`,(0,i.jsx)(a.h2,{children:`小结`}),`
`,(0,i.jsxs)(a.ul,{children:[`
`,(0,i.jsx)(a.li,{children:`原理图只表达连接关系，元件在图上的位置和线的长短都没有意义。`}),`
`,(0,i.jsx)(a.li,{children:`同名的网络标号、电源符号、地符号相连；交叉线有圆点才相连；NC 是故意不接。`}),`
`,(0,i.jsx)(a.li,{children:`读图顺序：电源 → 地 → 主芯片 → 输入 → 输出 → 通信，把整张图拆成认识的小块。`}),`
`,(0,i.jsx)(a.li,{children:`习惯上信号左进右出、电源在上地在下；芯片旁的小电容多半是去耦。`}),`
`,(0,i.jsx)(a.li,{children:`原理图、BOM、PCB 靠位号互相对照。`}),`
`]})]})}function o(e={}){let{wrapper:n}={...t(),...e.components};return n?(0,i.jsx)(n,{...e,children:(0,i.jsx)(a,{...e})}):a(e)}function s(e,t){throw Error(`Expected `+(t?`component`:`object`)+" `"+e+"` to be defined: you likely forgot to import, pass, or provide it.")}export{o as default};