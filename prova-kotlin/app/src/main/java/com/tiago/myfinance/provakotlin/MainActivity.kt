package com.tiago.myfinance.provakotlin

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.KeyboardArrowLeft
import androidx.compose.material.icons.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.List
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.roundToInt

// Prova Kotlin/Compose do Fluxo — dados de exemplo tirados do print do Tiago (18/12/2026).
// Nada aqui lê o banco real; é só para sentir fluidez/movimento no dedo.

val Hero = Color(0xFF064E3B)
val HeroDeep = Color(0xFF04382B)
val Verde = Color(0xFF15803D)
val Vermelho = Color(0xFFDC2626)
val Fundo = Color(0xFFF1F5F9)
val ResumoFundo = Color(0xFFE7F4EC)
val Cinza = Color(0xFF64748B)

data class Lanc(
    val id: Int, val nome: String, val valor: Double, val sub: String,
    val selo: String, val seloCor: Color, val filhos: List<Lanc> = emptyList(),
    val parcela: String? = null, val progresso: Float = 0f,
)
data class Dia(val titulo: String, val prev: String, val efet: String, val itens: List<Lanc>)

fun dadosDez() = listOf(
    Dia("Hoje · 18/12", "-R$ 481,79", "R$ 360,23", listOf(
        Lanc(1, "Transferência • Poupança", -350.00, "Inter → Nubank", "Transferido", Cinza),
        Lanc(2, "Energia", -411.79, "Consumo › Energia", "Não pago", Vermelho),
        Lanc(3, "Muro", -200.00, "Manutenção Residencial", "Não pago", Vermelho),
        Lanc(4, "Pix recebido", 480.00, "Renda › Retorno", "Recebido", Verde),
    )),
    Dia("19/12", "-R$ 612,40", "R$ 360,23", listOf(
        Lanc(5, "Condomínio", -612.40, "Cota + Fundo + Piscina", "Não pago", Vermelho, parcela = "18/24", progresso = 0.75f),
        Lanc(6, "Compra Mensal", -924.12, "Nota fiscal · 32 itens", "Pago", Cinza),
    )),
    Dia("20/12", "R$ 1.026,15", "R$ 360,23", listOf(
        Lanc(7, "13º Salário • 2º", 1538.07, "2 itens", "Não pago", Vermelho, filhos = listOf(
            Lanc(71, "2ª Parcela", 1750.00, "Renda › Salário", "Não pago", Vermelho),
            Lanc(72, "INSS", -211.93, "Folha de Pagamento", "Não pago", Vermelho),
        )),
        Lanc(8, "Aluguel • Nicolino Raia", -1252.99, "Manutenção Residencial › Aluguel", "Não pago", Vermelho, parcela = "3/30", progresso = 0.10f),
    )),
    Dia("21/12", "-R$ 988,17", "R$ 360,23", listOf(
        Lanc(9, "Salário Líquido", 3009.92, "9 itens", "Não pago", Vermelho, filhos = listOf(
            Lanc(91, "Salário Bruto", 6300.00, "Renda › Salário", "Não pago", Vermelho),
            Lanc(92, "Imposto de Renda", -1594.67, "Folha de Pagamento", "Não pago", Vermelho),
            Lanc(93, "INSS", -988.07, "Folha de Pagamento", "Não pago", Vermelho),
            Lanc(94, "Plano de Saúde", -273.24, "Folha de Pagamento", "Não pago", Vermelho),
            Lanc(95, "Previdência Privada", -219.06, "Folha de Pagamento", "Não pago", Vermelho),
            Lanc(96, "Desconto Sindical", -102.10, "Folha de Pagamento", "Não pago", Vermelho, parcela = "2/3", progresso = 0.66f),
            Lanc(97, "Refeição", -40.72, "Folha de Pagamento", "Não pago", Vermelho),
            Lanc(98, "Seguro de Vida", -36.58, "Folha de Pagamento", "Não pago", Vermelho),
            Lanc(99, "Plano Odontológico", -35.64, "Folha de Pagamento", "Não pago", Vermelho),
        )),
        Lanc(10, "Reajuste Anual - 7%", 715.00, "Renda › Salário", "Não pago", Vermelho),
        Lanc(11, "Financiamento • Geraldo Felipe Faria", -1849.54, "Financiamento › Loteadora", "Não pago", Vermelho, parcela = "66/152", progresso = 0.43f),
        Lanc(12, "Financiamento • Dr. F. M", -970.54, "Financiamento › Banco", "Não pago", Vermelho, parcela = "102/330", progresso = 0.31f),
        Lanc(13, "Empréstimo (Jorge)", -540.00, "Empréstimo › Pessoa Física", "Não pago", Vermelho, parcela = "56/84", progresso = 0.66f),
    )),
    Dia("22/12", "-R$ 1.140,30", "R$ 360,23", listOf(
        Lanc(14, "Fonoaudiólogia (Unifran)", -356.92, "Estudo › Curso Superior", "Não pago", Vermelho, parcela = "11/48", progresso = 0.23f),
        Lanc(15, "Gasolina", -160.00, "Automóvel › Combustível", "Não pago", Vermelho),
        Lanc(16, "Aluguel recebido • Dr. F. M", 1197.07, "Renda › Aluguel", "Não pago", Vermelho, parcela = "18/30", progresso = 0.60f),
    )),
)

fun dadosJan() = listOf(
    Dia("05/01", "R$ 1.192,62", "R$ 360,23", listOf(
        Lanc(21, "Cota • FGTS", 730.62, "Renda › Salário", "Não pago", Vermelho, parcela = "12/12", progresso = 1f),
        Lanc(22, "Aluguel • Nicolino Raia", -1252.99, "Manutenção Residencial › Aluguel", "Não pago", Vermelho, parcela = "4/30", progresso = 0.13f),
    )),
    Dia("18/01", "R$ 842,10", "R$ 360,23", listOf(
        Lanc(23, "Fatura Inter ••6830", -75.74, "Vence 18/01 · Fechada", "Não pago", Vermelho),
        Lanc(24, "Salário Líquido", 3009.92, "9 itens", "Não pago", Vermelho),
    )),
)

fun fmt(v: Double): String {
    val s = String.format(java.util.Locale("pt", "BR"), "%,.2f", abs(v))
    return (if (v < 0) "-R$ " else "+R$ ") + s
}

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { MaterialTheme { FluxoProva() } }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun FluxoProva() {
    var mesIdx by remember { mutableIntStateOf(0) } // 0=dez/26, 1=jan/27 (prova)
    val meses = listOf("09/26", "10/26", "11/26", "12/26", "01/27", "02/27", "03/27", "04/27")
    val selMes = 3 + mesIdx
    val dias = if (mesIdx == 0) dadosDez() else dadosJan()
    val listState = rememberLazyListState()
    val scope = rememberCoroutineScope()
    var pagos by remember { mutableStateOf(setOf<Int>()) }
    var aviso by remember { mutableStateOf<String?>(null) }

    // Resumo recolhe acompanhando o dedo: progresso direto do scroll da lista.
    val scrollPx by remember {
        derivedStateOf {
            if (listState.firstVisibleItemIndex > 0) 400
            else listState.firstVisibleItemScrollOffset
        }
    }
    var resumoAbertoManual by remember { mutableStateOf<Boolean?>(null) }
    val alvo = when (resumoAbertoManual) {
        true -> 0f; false -> 1f
        null -> (scrollPx / 420f).coerceIn(0f, 1f)
    }
    val recolhe by animateFloatAsState(alvo, spring(stiffness = Spring.StiffnessMediumLow), label = "resumo")

    Scaffold(
        containerColor = Fundo,
        bottomBar = { Rodape() },
        snackbarHost = {
            aviso?.let { msg ->
                Snackbar(Modifier.padding(12.dp), action = { TextButton(onClick = { aviso = null }) { Text("OK") } }) { Text(msg) }
            }
        },
    ) { pad ->
        Column(Modifier.padding(pad).fillMaxSize()) {
            // Hero
            Box(
                Modifier.fillMaxWidth()
                    .clip(RoundedCornerShape(bottomStart = 24.dp, bottomEnd = 24.dp))
                    .background(Brush.verticalGradient(listOf(Hero, HeroDeep)))
                    .padding(horizontal = 16.dp, vertical = 14.dp)
            ) {
                Text("Fluxo", color = Color.White, fontSize = 22.sp, fontWeight = FontWeight.Bold)
                Text("prova Kotlin", color = Color.White.copy(alpha = 0.7f), fontSize = 12.sp,
                    modifier = Modifier.align(Alignment.CenterEnd).padding(end = 44.dp))
                Icon(Icons.Filled.Add, "Novo lançamento", tint = Color.White,
                    modifier = Modifier.align(Alignment.CenterEnd).size(30.dp))
            }
            // Carrossel mês/ano — setas nas bordas, chips numéricos curtos
            Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { if (mesIdx > 0) mesIdx-- }, modifier = Modifier.size(40.dp)) {
                    Icon(Icons.Filled.KeyboardArrowLeft, "Mês anterior", tint = Hero)
                }
                LazyRow(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(6.dp),
                    contentPadding = PaddingValues(horizontal = 2.dp)) {
                    itemsIndexed(meses) { i, m ->
                        val sel = i == selMes
                        Box(
                            Modifier.clip(RoundedCornerShape(50))
                                .background(if (sel) Hero else Color.White)
                                .border(1.dp, if (sel) Hero else Color(0xFFE2E8F0), RoundedCornerShape(50))
                                .clickable { mesIdx = (i - 3).coerceIn(0, 1) }
                                .padding(horizontal = 14.dp, vertical = 7.dp)
                        ) {
                            Text(m, color = if (sel) Color.White else Cinza,
                                fontWeight = if (sel) FontWeight.Bold else FontWeight.Normal, fontSize = 14.sp)
                        }
                    }
                }
                IconButton(onClick = { if (mesIdx < 1) mesIdx++ }, modifier = Modifier.size(40.dp)) {
                    Icon(Icons.Filled.KeyboardArrowRight, "Próximo mês", tint = Hero)
                }
            }
            // Resumo do mês (recolhe com a rolagem, toque abre/fecha)
            Resumo(recolhe, mesIdx) { resumoAbertoManual = recolhe > 0.5f }
            // Lista — cards perto das bordas (6dp), igual ao aprovado
            LazyColumn(state = listState, modifier = Modifier.weight(1f),
                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)) {
                dias.forEach { dia ->
                    item(key = "h" + dia.titulo) { CabecalhoDia(dia) }
                    items(dia.itens, key = { it.id }) { lanc ->
                        CardLancamento(
                            lanc = lanc,
                            pago = lanc.id in pagos,
                            onPagar = { pagos = pagos + lanc.id; aviso = "${lanc.nome}: efetivado (prova, nada gravado)" },
                            onExcluir = { aviso = "Excluir é só desenho na prova — nada apagado" },
                        )
                    }
                }
                item { Spacer(Modifier.height(24.dp)) }
            }
        }
    }
    LaunchedEffect(mesIdx) { listState.scrollToItem(0) }
    LaunchedEffect(aviso) { if (aviso != null) { kotlinx.coroutines.delay(2600); aviso = null } }
}

@Composable
fun CabecalhoDia(dia: Dia) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Text(dia.titulo, fontWeight = FontWeight.Bold, fontSize = 14.sp, color = Color(0xFF1E293B))
        Spacer(Modifier.weight(1f))
        Box(Modifier.clip(RoundedCornerShape(50)).background(Color.White)
            .border(1.dp, Color(0xFFE2E8F0), RoundedCornerShape(50)).padding(horizontal = 10.dp, vertical = 4.dp)) {
            Text("Prev. ${dia.prev} · Efet. ${dia.efet}", fontSize = 12.sp, color = Cinza)
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun Resumo(recolhe: Float, mesIdx: Int, onToque: () -> Unit) {
    val altura = (196 - 152 * recolhe).dp
    val pager = rememberPagerState(pageCount = { 3 })
    Box(
        Modifier.padding(horizontal = 6.dp).fillMaxWidth().height(altura)
            .clip(RoundedCornerShape(16.dp)).background(ResumoFundo)
            .border(1.dp, Color(0xFFA7F3D0), RoundedCornerShape(16.dp))
            .clickable { onToque() }
    ) {
        Column(Modifier.fillMaxSize().padding(horizontal = 14.dp, vertical = 10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Resumo do mês", fontWeight = FontWeight.Bold, color = Hero, fontSize = 15.sp)
                Spacer(Modifier.weight(1f))
                repeat(3) { i ->
                    Box(Modifier.size(if (pager.currentPage == i) 8.dp else 6.dp).clip(CircleShape)
                        .background(if (pager.currentPage == i) Hero else Color(0xFF94A3B8)))
                    Spacer(Modifier.width(5.dp))
                }
                Text(if (recolhe > 0.5f) "▸" else "▾", color = Hero, fontSize = 16.sp)
            }
            if (recolhe < 0.85f) {
                HorizontalPager(pager, Modifier.weight(1f).alpha(1f - recolhe)) { pagina ->
                    Column(Modifier.fillMaxSize().padding(top = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                        when (pagina) {
                            0 -> {
                                Text("Orçamento", fontWeight = FontWeight.Bold, color = Hero)
                                if (mesIdx == 0) {
                                    Text("Falta R$ 1.078,84 de R$ 2.700,00", fontSize = 13.sp, color = Cinza)
                                    Spacer(Modifier.height(6.dp))
                                    LinhaResumo("Gasolina", "R$ 160,00"); LinhaResumo("FVL", "R$ 477,00")
                                    LinhaResumo("Proteína", "R$ 176,22"); LinhaResumo("Restante", "R$ 279,90")
                                } else {
                                    Text("Falta R$ 2.700,00 de R$ 2.700,00", fontSize = 13.sp, color = Cinza)
                                    Spacer(Modifier.height(6.dp))
                                    LinhaResumo("Gasto", "R$ 0,00"); LinhaResumo("Começa zerado", "—")
                                }
                            }
                            1 -> {
                                Text("Programação", fontWeight = FontWeight.Bold, color = Color(0xFFB45309))
                                Text("Nenhum item programado", fontSize = 13.sp, color = Cinza)
                            }
                            else -> {
                                Text("Poupança", fontWeight = FontWeight.Bold, color = Color(0xFF0F766E))
                                Text("Nenhuma meta ativa", fontSize = 13.sp, color = Cinza)
                            }
                        }
                        Spacer(Modifier.weight(1f))
                        Box(Modifier.clip(RoundedCornerShape(10.dp)).background(Hero)
                            .padding(horizontal = 18.dp, vertical = 9.dp)) {
                            Text("Cadastrar / alterar ›", color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun LinhaResumo(nome: String, valor: String) {
    Row(Modifier.fillMaxWidth(0.86f).padding(vertical = 2.dp)) {
        Text(nome, fontSize = 13.sp, color = Color(0xFF334155))
        Spacer(Modifier.weight(1f))
        Text(valor, fontSize = 13.sp, fontWeight = FontWeight.Bold, color = Color(0xFF334155))
    }
}

@Composable
fun CardLancamento(lanc: Lanc, pago: Boolean, onPagar: () -> Unit, onExcluir: () -> Unit) {
    val offset = remember { Animatable(0f) }
    val scope = rememberCoroutineScope()
    val densidade = LocalDensity.current
    val limite = with(densidade) { 110.dp.toPx() }
    var aberto by remember { mutableStateOf(false) }

    Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp))) {
        // Fundo do swipe: direita = efetivar (verde), esquerda = excluir (vermelho)
        Row(Modifier.matchParentSize()) {
            Box(Modifier.weight(1f).fillMaxHeight().background(Verde).padding(start = 18.dp),
                contentAlignment = Alignment.CenterStart) {
                Text(if (lanc.valor >= 0) "Receber" else "Pagar", color = Color.White, fontWeight = FontWeight.Bold)
            }
            Box(Modifier.weight(1f).fillMaxHeight().background(Vermelho).padding(end = 18.dp),
                contentAlignment = Alignment.CenterEnd) {
                Text("Excluir", color = Color.White, fontWeight = FontWeight.Bold)
            }
        }
        Column(
            Modifier.offset { IntOffset(offset.value.roundToInt(), 0) }
                .fillMaxWidth().background(Color.White)
                .pointerInput(lanc.id) {
                    detectHorizontalDragGestures(
                        onDragEnd = {
                            scope.launch {
                                when {
                                    offset.value > limite -> { onPagar() }
                                    offset.value < -limite -> { onExcluir() }
                                }
                                offset.animateTo(0f, spring(dampingRatio = 0.72f, stiffness = Spring.StiffnessMediumLow))
                            }
                        },
                        onHorizontalDrag = { change, drag ->
                            change.consume()
                            scope.launch { offset.snapTo((offset.value + drag).coerceIn(-limite * 1.6f, limite * 1.6f)) }
                        },
                    )
                }
                .animateContentSize(spring(stiffness = Spring.StiffnessMediumLow))
                .padding(horizontal = 14.dp, vertical = 11.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(lanc.nome, fontSize = 15.sp, fontWeight = FontWeight.SemiBold,
                        color = Color(0xFF1E293B), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(lanc.sub, fontSize = 12.sp, color = Cinza, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                Column(horizontalAlignment = Alignment.End) {
                    Text(fmt(lanc.valor), fontSize = 15.sp, fontWeight = FontWeight.Bold,
                        color = if (lanc.valor >= 0) Verde else Vermelho)
                    // Selo alinhado com o último número (mesma régua do valor)
                    val seloTxt = if (pago) (if (lanc.valor >= 0) "Recebido" else "Pago") else lanc.selo
                    val seloCor = if (pago) Cinza else lanc.seloCor
                    Box(Modifier.padding(top = 3.dp).clip(RoundedCornerShape(50))
                        .background(seloCor.copy(alpha = 0.12f)).padding(horizontal = 8.dp, vertical = 2.dp)) {
                        Text(seloTxt, fontSize = 11.sp, color = seloCor, fontWeight = FontWeight.Bold)
                    }
                }
            }
            if (lanc.parcela != null) {
                Spacer(Modifier.height(7.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.clip(RoundedCornerShape(50)).background(Color(0xFFF1F5F9))
                        .padding(horizontal = 8.dp, vertical = 2.dp)) {
                        Text(lanc.parcela, fontSize = 11.sp, color = Cinza, fontWeight = FontWeight.Bold)
                    }
                    Spacer(Modifier.width(8.dp))
                    LinearProgressIndicator(progress = { lanc.progresso },
                        modifier = Modifier.weight(1f).height(5.dp).clip(RoundedCornerShape(50)),
                        color = Hero, trackColor = Color(0xFFE2E8F0))
                }
            }
            if (lanc.filhos.isNotEmpty()) {
                Text(if (aberto) "▾ recolher" else "▸ ${lanc.filhos.size} itens",
                    fontSize = 12.sp, color = Hero, fontWeight = FontWeight.Bold,
                    modifier = Modifier.padding(top = 6.dp).clickable { aberto = !aberto })
                if (aberto) {
                    Row(Modifier.padding(top = 4.dp)) {
                        Box(Modifier.width(3.dp).fillMaxHeight().clip(RoundedCornerShape(50))
                            .background(Color(0xFF475569)))
                        Column(Modifier.padding(start = 12.dp)) {
                            lanc.filhos.forEach { f ->
                                Row(Modifier.fillMaxWidth().padding(vertical = 5.dp),
                                    verticalAlignment = Alignment.CenterVertically) {
                                    Text(f.nome, fontSize = 13.sp, color = Color(0xFF334155),
                                        modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    if (f.parcela != null) {
                                        Text(f.parcela, fontSize = 11.sp, color = Cinza,
                                            modifier = Modifier.padding(end = 8.dp))
                                    }
                                    Text(fmt(f.valor), fontSize = 13.sp, fontWeight = FontWeight.Bold,
                                        color = if (f.valor >= 0) Verde else Vermelho)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun Rodape() {
    Row(Modifier.fillMaxWidth().background(Color.White).padding(vertical = 8.dp),
        horizontalArrangement = Arrangement.SpaceEvenly, verticalAlignment = Alignment.CenterVertically) {
        ItemRodape(Icons.Filled.Home, "Início", false)
        ItemRodape(Icons.Filled.List, "Fluxo", true)
        ItemRodape(Icons.Filled.Person, "Cadastro", false)
        ItemRodape(Icons.Filled.Settings, "Ajustes", false)
    }
}

@Composable
fun ItemRodape(icone: androidx.compose.ui.graphics.vector.ImageVector, rotulo: String, sel: Boolean) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Icon(icone, rotulo, tint = if (sel) Hero else Cinza, modifier = Modifier.size(24.dp))
        Text(rotulo, fontSize = 11.sp, color = if (sel) Hero else Cinza,
            fontWeight = if (sel) FontWeight.Bold else FontWeight.Normal)
    }
}
