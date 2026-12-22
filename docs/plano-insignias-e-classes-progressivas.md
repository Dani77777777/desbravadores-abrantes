# Plano: classes progressivas e insígnias

> **Estado: só plano, por decidir.** Não há código nem migração. A classe Líder já está feita à parte (`supabase-migration-classe-lider.sql`).

## O que se pretende
Registar o que cada desbravador já conquistou (classes progressivas e insígnias) e mostrá-lo no perfil, na Gestão, no Hub e nos vídeos do ano. Quem não tem nenhuma não vê um espaço vazio: a parte simplesmente não aparece.

## Como ficaria

### 1. Base de dados
- **`club_badges`** (catálogo): tipo (`classe_progressiva` ou `insignia`), nome, classe a que pertence (opcional), imagem, ordem, ativa. Fica em tabela, e não num enum como as classes, para a coordenação poder acrescentar sem migração.
- **`member_badges`** (conquistas): membro, insígnia, data, quem registou. Uma vez por membro e insígnia.
- A conquista **não se perde ao mudar de classe**, nem quando a pessoa passa a Líder.
- Quem regista: coordenação em todos, dirigentes só na sua classe (a mesma regra da investidura). O membro só vê.

### 2. Site
- **Gestão → Membros → Gerir:** separador «Insígnias» para dar e tirar, e registo em grupo depois de uma investidura.
- **Catálogo** com nome e imagem, só para a coordenação.
- **Perfil:** «As minhas insígnias», só se houver alguma.
- Aviso ao membro quando recebe uma (opcional ao registar).

### 3. Retrospetiva e vídeos
- `ranking_season_retrospective` passa a devolver também `badges`: total do ano, por tipo, e quem recebeu.
- Cena nova **«Conquistas do ano»** no vídeo do clube, com as imagens. Sem dados, a cena não entra (é assim que as outras já funcionam), e os clubes com a base de dados antiga continuam a gerar o vídeo.
- No vídeo nacional, só totais por clube, se o Hub os vier a receber.

### 4. Hub Nacional
- No máximo contagens por membro. Fica para o fim, porque são dados de menores.

## Ordem sugerida
1. Base de dados, catálogo e registo na Gestão.
2. Perfil do membro.
3. Retrospetiva do site e vídeo do clube.
4. Hub e vídeo nacional.

## Por decidir
1. **Lista oficial** das classes progressivas e das insígnias, e a que classe pertence cada uma.
2. **Imagens:** há ficheiros oficiais que se possam usar, ou desenham-se?
3. Dão **XP ou Gold**? (Sugestão: não, para não mexer no ranking ao registar as antigas.)
4. Registam-se as **antigas**, com a data real, ou só daqui para a frente?
5. Os outros membros **veem** as insígnias de cada um, ou só o próprio e a direção?
6. Requisitos passo a passo de cada classe progressiva, ou só «concluída»? (Sugestão: começar por «concluída».)
